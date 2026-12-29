import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { isSameName, type ContentFilterRules, type MetadataCandidate } from '@bookorbit/types';
import { lastValueFrom, toArray } from 'rxjs';

import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { normalizeMetadataText } from '../../common/utils/metadata-text-normalize.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { MAX_OFFSET_ROWS, isOffsetWithinLimit } from '../../common/constants/pagination.constants';
import { authorsAgree } from '../../common/text-match/author-match';
import type { CreateMetadataOnlyBookDto } from '../book/dto/create-metadata-only-book.dto';
import {
  METADATA_ONLY_BOOK_UNAVAILABLE,
  MetadataOnlyBookService,
  requesterContentFilters,
  type MetadataOnlyRequester,
} from '../book/metadata-only-book.service';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { AudibleDiscoveryService } from '../metadata-fetch/audible-discovery.service';
import { MetadataFetchService } from '../metadata-fetch/metadata-fetch.service';
import type { MetadataSearchEvent } from '../metadata-fetch/metadata-fetch.service';
import { LibraryService } from '../library/library.service';
import { ContentFilterRepository } from '../user/content-filter.repository';
import { CollectionRepository } from './collection.repository';
import { FollowedBooksNotifier, type FoundBook } from './followed-books-notifier.service';
import { mayBeNewRelease } from './new-release';

const DISCOVERY_POLL_INTERVAL_MS = 60_000;
const DISCOVERY_BATCH_SIZE = 10;
const DISCOVERY_CONCURRENCY = 2;
const DEFAULT_DISCOVERY_INTERVAL_HOURS = 24;
const FAILURE_RETRY_DELAY_MS = 60 * 60 * 1_000;
const AMBIGUOUS_MATCH_MESSAGE = 'An existing book match needs review';
const UNAVAILABLE_MESSAGE = 'This book cannot be added to this library';

type CollectionSource = {
  collectionId: number;
  userId: number;
  type: 'author' | 'series' | 'custom' | null;
  libraryId: number | null;
  authorId: number | null;
  seriesId: number | null;
  followingEnabled: boolean | null;
  autoAddEnabled: boolean | null;
  authorName: string | null;
  seriesName: string | null;
  ownerIsSuperuser: boolean;
  ownerActive: boolean;
  lastDiscoveryAt: Date | null;
};

type AddCandidateOptions = {
  contentFilters: ContentFilterRules | undefined;
  confirmedBookId?: number;
  automaticallyAdded?: boolean;
  separateFromBookIds?: number[];
  expectedStatus?: 'pending' | 'failed';
};

function conflictCode(error: ConflictException): unknown {
  const response = error.getResponse();
  return typeof response === 'object' && response !== null && 'errorCode' in response ? response.errorCode : undefined;
}

/** Enough to leave a book out of the news, but not to merge it with the one in the library. */
function isSameBook(reasons: string[]): boolean {
  return reasons.includes('title') && (reasons.includes('author') || reasons.includes('series'));
}

@Injectable()
export class CollectionFollowingService {
  private readonly logger = new Logger(CollectionFollowingService.name);
  private scheduledRunActive = false;

  constructor(
    private readonly repo: CollectionRepository,
    private readonly libraryService: LibraryService,
    private readonly metadataOnlyBooks: MetadataOnlyBookService,
    private readonly audibleDiscovery: AudibleDiscoveryService,
    private readonly metadataFetch: MetadataFetchService,
    private readonly appSettings: AppSettingsService,
    private readonly config: ConfigService,
    private readonly bookChanges: BookChangesService,
    private readonly contentFilters: ContentFilterRepository,
    private readonly notifier: FollowedBooksNotifier,
  ) {}

  @Interval(DISCOVERY_POLL_INTERVAL_MS)
  async runScheduledChecks(): Promise<void> {
    if (this.scheduledRunActive) return;
    this.scheduledRunActive = true;
    try {
      const due = await this.repo.findDueFollowingCollections(DISCOVERY_BATCH_SIZE);
      await mapWithConcurrency(due, DISCOVERY_CONCURRENCY, async ({ collectionId }) => {
        try {
          await this.checkCollection(collectionId, undefined, true);
        } catch (error) {
          const errorClass = error instanceof Error ? error.name : 'Error';
          const errorMessage = error instanceof Error ? sanitizeLogValue(error.message) : 'Unknown error';
          try {
            await this.repo.updateDiscoveryCheck(collectionId, {
              nextDiscoveryAt: new Date(Date.now() + FAILURE_RETRY_DELAY_MS),
              lastDiscoveryStatus: 'failed',
              lastDiscoveryError: errorMessage,
            });
          } catch (retryError) {
            const retryErrorClass = retryError instanceof Error ? retryError.name : 'Error';
            this.logger.warn(
              `[collection.discovery.retry_state] [fail] collectionId=${collectionId} errorClass=${retryErrorClass} error="retry state could not be saved" - failed to persist discovery retry state`,
            );
          }
          this.logger.warn(
            `[collection.discovery.scheduled] [fail] collectionId=${collectionId} errorClass=${errorClass} error="collection check failed" - scheduled discovery failed`,
          );
        }
      });
    } finally {
      this.scheduledRunActive = false;
    }
  }

  async checkNow(collectionId: number, user: MetadataOnlyRequester) {
    const result = await this.checkCollection(collectionId, user, false);
    if (result.outcome === 'locked') throw new ConflictException('A discovery check is already running for this collection');
    return result;
  }

  async list(collectionId: number, libraryId: number, user: MetadataOnlyRequester, status: string | undefined, limit: number, offset: number) {
    if (status && !['pending', 'added', 'dismissed', 'failed'].includes(status)) {
      throw new BadRequestException('Invalid discovery status');
    }
    const boundedLimit = Math.min(Math.max(limit, 1), 100);
    const boundedOffset = Math.max(offset, 0);
    if (!isOffsetWithinLimit(boundedLimit * boundedOffset)) {
      throw new BadRequestException(`pagination window is too deep; offset * limit must be <= ${MAX_OFFSET_ROWS}`);
    }
    const page = await this.repo.listDiscoveries(collectionId, status, boundedLimit, boundedOffset);
    const [source] = await this.repo.findCollectionSourceAndOwner(collectionId);
    if (!source || source.libraryId !== libraryId) throw new NotFoundException('Collection not found');
    const inputs = page.items.flatMap((item) => {
      const input = this.toMetadataInput(source, item.candidate);
      return input ? [{ discoveryId: item.id, input }] : [];
    });
    const results = await this.metadataOnlyBooks.findIdentityMatches(
      inputs.map(({ input }) => input),
      { contentFilters: requesterContentFilters(user) },
    );
    const matchById = new Map(inputs.map(({ discoveryId }, index) => [discoveryId, results[index]!]));
    return {
      ...page,
      items: page.items.map((item) => {
        const identity = matchById.get(item.id);
        const matches = identity?.matches ?? [];
        const confirmed = !identity?.overflow && matches.length === 1 && matches[0]!.confirmed;
        const existingBookStatus = confirmed ? 'existing' : matches.length || identity?.overflow ? 'ambiguous' : 'new';
        return {
          ...item,
          existingBookStatus,
          existingBookId: confirmed ? matches[0]!.bookId : null,
          existingBookIds: matches.map((match) => match.bookId),
          existingBookMatches: matches,
          existingMatchOverflow: identity?.overflow ?? false,
          existingHasFiles: confirmed ? matches[0]!.hasFiles : null,
        };
      }),
    };
  }

  async approve(
    collectionId: number,
    discoveryIds: number[],
    user: MetadataOnlyRequester,
    confirmations?: Array<{ discoveryId: number; bookId?: number; separateFromBookIds?: number[] }>,
  ) {
    return this.processSelected(collectionId, discoveryIds, user, 'pending', confirmations);
  }

  async retry(collectionId: number, discoveryIds: number[], user: MetadataOnlyRequester) {
    return this.processSelected(collectionId, discoveryIds, user, 'failed');
  }

  async dismiss(collectionId: number, discoveryIds: number[]) {
    const ids = [...new Set(discoveryIds)];
    const locked = await this.repo.withDiscoveryLock(collectionId, async () => {
      for (const id of ids) {
        const [discovery] = await this.repo.findDiscoveryById(collectionId, id);
        if (!discovery) throw new NotFoundException('Discovery not found');
        if (discovery.status === 'pending' || discovery.status === 'failed') {
          await this.repo.updateDiscovery(id, { status: 'dismissed', error: null });
        }
      }
      return { dismissed: ids.length };
    });
    if (!locked.locked) throw new ConflictException('A discovery check is already running for this collection');
    return locked.result;
  }

  private async checkCollection(collectionId: number, user: MetadataOnlyRequester | undefined, scheduled: boolean) {
    const startedAt = Date.now();
    const locked = await this.repo.withDiscoveryLock(collectionId, async () => {
      const [source] = await this.repo.findCollectionSourceAndOwner(collectionId);
      if (!source) throw new NotFoundException('Collection not found');
      if (source.type === 'custom' || source.libraryId == null || (!source.authorId && !source.seriesId)) {
        throw new ConflictException('Following is available only for assigned author and series collections');
      }
      if (scheduled && !source.followingEnabled) return { outcome: 'disabled' as const };
      if (!source.ownerActive) return this.recordFailure(source, 'Collection owner is inactive');

      const identity = user ?? {
        id: source.userId,
        isSuperuser: source.ownerIsSuperuser,
        contentFilters: await this.contentFilters.findByUserId(source.userId),
      };
      try {
        await this.libraryService.verifyAccessLevel(identity, source.libraryId, 'editor');
      } catch (error) {
        if (!scheduled) throw error;
        return this.recordFailure(source, 'Collection owner no longer has editor access');
      }
      this.logger.log(
        `[collection.discovery.check] [start] collectionId=${collectionId} userId=${source.userId} scheduled=${scheduled} - collection discovery started`,
      );
      // The first check brings in everything already out, so nothing it finds is news.
      const announce = scheduled && (source.lastDiscoveryAt !== null || (await this.repo.hasDiscoveries(collectionId)));
      const { candidates, failed } = await this.discover(source);
      const found: FoundBook[] = [];
      let discovered = 0;
      let autoAdded = 0;
      try {
        for (const candidate of candidates) {
          const title = candidate.title?.trim() || candidate.displayTitle?.trim();
          const providerId = candidate.providerId.trim();
          if (!title || !providerId || providerId.length > 512) continue;
          const normalizedCandidate = { ...candidate, providerId };
          const identityKey = this.identityKey(source, title);
          const row = await this.repo.upsertDiscovery({
            collectionId,
            authorId: source.authorId,
            seriesId: source.seriesId,
            provider: candidate.provider,
            providerId,
            identityKey,
            candidate: normalizedCandidate,
          });
          if (row.status === 'dismissed' || row.status === 'added') continue;
          discovered += 1;
          if (announce && row.isNew && mayBeNewRelease(candidate) && !(await this.isInLibrary(source, normalizedCandidate, identity))) {
            found.push({ discoveryId: row.id, title, publishedDate: candidate.publishedDate ?? null });
          }
          if (source.followingEnabled && source.autoAddEnabled) {
            const outcome = await this.addCandidate(source, row.id, normalizedCandidate, {
              contentFilters: requesterContentFilters(identity),
              automaticallyAdded: true,
            });
            if (outcome === 'added') autoAdded += 1;
          }
        }
      } finally {
        // These books are no longer new in the next check, so they are announced even when this one breaks off.
        await this.notifier.announce(source, found);
      }

      const now = new Date();
      const status = failed && candidates.length === 0 ? 'failed' : 'partial';
      const intervalHours = this.config.get<number>('collectionDiscovery.intervalHours') ?? DEFAULT_DISCOVERY_INTERVAL_HOURS;
      await this.repo.updateDiscoveryCheck(collectionId, {
        ...(failed ? {} : { lastDiscoveryAt: now }),
        nextDiscoveryAt: new Date(now.getTime() + (failed ? FAILURE_RETRY_DELAY_MS : intervalHours * 60 * 60 * 1_000)),
        lastDiscoveryStatus: status,
        lastDiscoveryError: failed ? 'One or more metadata providers did not complete' : null,
      });
      this.logger.log(
        `[collection.discovery.check] [end] collectionId=${collectionId} durationMs=${Date.now() - startedAt} discovered=${discovered} autoAdded=${autoAdded} providerState=${failed ? 'partial' : 'incomplete'} - collection discovery completed`,
      );
      return { outcome: status, discovered, autoAdded, lastDiscoveryAt: failed ? null : now };
    });
    if (!locked.locked) return { outcome: 'locked' as const };
    return locked.result;
  }

  private async discover(source: CollectionSource): Promise<{ candidates: MetadataCandidate[]; failed: boolean }> {
    try {
      if (source.type === 'author' && source.authorName) {
        const discoveryConfig = await this.appSettings.getDiscoveryConfig();
        if (!this.audibleDiscovery.enabledIn(discoveryConfig)) return { candidates: [], failed: true };
        const response = await this.audibleDiscovery.releases(source.authorName, discoveryConfig, false, new AbortController().signal);
        if (response === 'unavailable' || response === 'miss') return { candidates: [], failed: true };
        if (response === 'noMatch') return { candidates: [], failed: false };
        return {
          candidates: response.filter((candidate) => this.matchesSource(source, candidate)),
          failed: false,
        };
      }

      if (source.type === 'series' && source.seriesName) {
        const events = await lastValueFrom(
          this.metadataFetch
            .search({ title: source.seriesName, seriesName: source.seriesName, maxCandidatesPerProvider: 20, resultsPerProvider: 20 }, undefined, {
              directive: { policy: 'default', allowFallback: true },
            })
            .pipe(toArray()),
          { defaultValue: [] as MetadataSearchEvent[] },
        );
        const candidates = events.flatMap((event) => (event.kind === 'candidate' ? [event.candidate] : []));
        const failed = events.some((event) => event.kind === 'status');
        return { candidates: candidates.filter((candidate) => this.matchesSource(source, candidate)), failed };
      }

      return { candidates: [], failed: true };
    } catch (error) {
      const errorClass = error instanceof Error ? error.name : 'Error';
      this.logger.warn(
        `[collection.discovery.provider] [fail] collectionId=${source.collectionId} errorClass=${errorClass} error="metadata provider request failed" - metadata provider request failed`,
      );
      return { candidates: [], failed: true };
    }
  }

  private async isInLibrary(source: CollectionSource, candidate: MetadataCandidate, user: MetadataOnlyRequester): Promise<boolean> {
    const input = this.toMetadataInput(source, candidate);
    if (!input) return false;
    const [identity] = await this.metadataOnlyBooks.findIdentityMatches([input], { contentFilters: requesterContentFilters(user) });
    return identity?.matches.some((match) => match.confirmed || isSameBook(match.reasons)) ?? false;
  }

  private matchesSource(source: CollectionSource, candidate: MetadataCandidate): boolean {
    if (source.type === 'author' && source.authorName) {
      return authorsAgree(source.authorName, candidate.authors ?? []) === true;
    }
    if (source.type === 'series' && source.seriesName) {
      return isSameName(source.seriesName, candidate.seriesName);
    }
    return false;
  }

  private identityKey(source: CollectionSource, title: string): string {
    const sourceKey = source.type === 'author' ? `author:${source.authorId}` : `series:${source.seriesId}`;
    const normalizedTitle = normalizeMetadataText(title) ?? title.trim().toLocaleLowerCase();
    return createHash('sha256').update(`${sourceKey}\n${normalizedTitle}`).digest('hex');
  }

  private toMetadataInput(source: CollectionSource, candidate: MetadataCandidate): CreateMetadataOnlyBookDto | null {
    const title = candidate.title?.trim() || candidate.displayTitle?.trim();
    if (!title || source.libraryId == null) return null;
    const authors = candidate.authors?.filter((name) => name.trim()) ?? [];
    if (source.type === 'author' && source.authorName && !authors.includes(source.authorName)) {
      const spelledOtherwise = authors.findIndex((name) => isSameName(name, source.authorName));
      if (spelledOtherwise >= 0) authors[spelledOtherwise] = source.authorName;
      else authors.unshift(source.authorName);
    }
    const seriesName = source.type === 'series' ? source.seriesName : candidate.seriesName;
    return {
      libraryId: source.libraryId,
      title,
      alternateTitles: [candidate.displayTitle, candidate.subtitle ? `${title}: ${candidate.subtitle}` : undefined].filter(
        (value): value is string => !!value && value !== title,
      ),
      authors,
      ...(seriesName
        ? {
            series: {
              name: seriesName,
              ...(candidate.seriesIndex != null ? { position: String(candidate.seriesIndex) } : {}),
            },
          }
        : {}),
      ...(candidate.description ? { description: candidate.description } : {}),
      ...(candidate.publishedDate ? { publishedDate: candidate.publishedDate } : {}),
      ...(candidate.publishedYear != null ? { publishedYear: candidate.publishedYear } : {}),
      ...(candidate.publisher ? { publisher: candidate.publisher } : {}),
      ...(candidate.language ? { language: candidate.language } : {}),
      ...(candidate.isbn10 || candidate.isbn13 ? { isbns: [candidate.isbn10, candidate.isbn13].filter((isbn): isbn is string => !!isbn) } : {}),
      providerIdentifiers: { [candidate.provider]: candidate.providerId },
      ...(candidate.coverUrl ? { coverUrl: candidate.coverUrl } : {}),
    };
  }

  private async addCandidate(
    source: CollectionSource,
    discoveryId: number,
    candidate: MetadataCandidate,
    { contentFilters, confirmedBookId, automaticallyAdded = false, separateFromBookIds, expectedStatus }: AddCandidateOptions,
  ): Promise<'added' | 'pending' | 'failed'> {
    const startedAt = Date.now();
    let committed = false;
    try {
      const result = await this.repo.withResolutionTransaction(async (tx) => {
        const [currentSource] = await this.repo.lockCollectionIdentity(source.collectionId, tx);
        if (
          !currentSource ||
          currentSource.libraryId !== source.libraryId ||
          currentSource.type !== source.type ||
          currentSource.authorId !== source.authorId ||
          currentSource.seriesId !== source.seriesId
        ) {
          throw new ConflictException('Collection source changed; review the discovery again');
        }
        const [discovery] = await this.repo.findDiscoveryForUpdate(source.collectionId, discoveryId, tx);
        if (!discovery) throw new NotFoundException('Discovery not found');
        if (discovery.status === 'added') return { outcome: 'added' as const };
        if (discovery.status === 'dismissed' || (expectedStatus && discovery.status !== expectedStatus)) {
          throw new ConflictException(`Discovery is not ${expectedStatus ?? 'pending'}`);
        }
        const item = this.toMetadataInput(source, discovery.candidate ?? candidate);
        if (!item) {
          await this.repo.updateDiscovery(discoveryId, { status: 'pending', error: 'Candidate metadata is incomplete' }, tx);
          return { outcome: 'pending' as const };
        }
        if (confirmedBookId != null) item.confirmedBookId = confirmedBookId;
        const summary = await this.metadataOnlyBooks.createInTransaction(tx, item, { separateFromBookIds, contentFilters });
        const bookIds = [summary.bookId];
        const linked =
          source.type === 'author' && source.authorId != null && source.libraryId != null
            ? await this.repo.findAuthorBookIdsForBooks(source.authorId, source.libraryId, bookIds, tx)
            : source.type === 'series' && source.seriesId != null && source.libraryId != null
              ? await this.repo.findSeriesBookIdsForBooks(source.seriesId, source.libraryId, bookIds, tx)
              : [];
        if (!linked.some(({ bookId }) => bookId === summary.bookId)) {
          throw new ConflictException({ errorCode: 'AMBIGUOUS_METADATA_ONLY_BOOK', message: AMBIGUOUS_MATCH_MESSAGE });
        }
        const memberships = await this.repo.addBooks(source.collectionId, bookIds, tx);
        await this.repo.updateDiscovery(
          discoveryId,
          {
            status: 'added',
            addedBookId: summary.bookId,
            autoAdded: automaticallyAdded,
            resolutionType: automaticallyAdded ? null : separateFromBookIds ? 'separate' : summary.outcome === 'reused' ? 'existing' : 'new',
            resolutionLibraryId: automaticallyAdded ? null : source.libraryId,
            resolutionConflictBookIds: separateFromBookIds ?? null,
            resolvedAt: automaticallyAdded ? null : new Date(),
            error: null,
          },
          tx,
        );
        return { outcome: 'added' as const, item, summary, membershipAdded: memberships.length > 0 };
      });
      committed = true;
      if (result.outcome === 'added' && 'item' in result && result.item && result.summary) {
        if (result.membershipAdded) this.bookChanges.notify({ userId: source.userId });
        await this.metadataOnlyBooks.finishCreate(result.item, result.summary);
      }
      return result.outcome;
    } catch (error) {
      if (committed) throw error;
      if (error instanceof ConflictException) {
        const code = conflictCode(error);
        if (code === METADATA_ONLY_BOOK_UNAVAILABLE) {
          await this.repo.updateDiscovery(discoveryId, { status: 'failed', autoAdded: false, error: UNAVAILABLE_MESSAGE });
          return 'failed';
        }
        if (code !== 'AMBIGUOUS_METADATA_ONLY_BOOK') throw error;
        await this.repo.updateDiscovery(discoveryId, { status: 'pending', error: AMBIGUOUS_MATCH_MESSAGE });
        return 'pending';
      }
      if (error instanceof HttpException) throw error;
      const errorClass = error instanceof Error ? error.name : 'Error';
      const errorMessage = sanitizeLogValue(error instanceof Error ? error.message : String(error));
      this.logger.warn(
        `[collection.discovery.resolve] [fail] collectionId=${source.collectionId} discoveryId=${discoveryId} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${errorMessage}" - discovery resolution failed`,
      );
      await this.repo.updateDiscovery(discoveryId, {
        status: 'failed',
        autoAdded: false,
        error: 'Metadata-only addition failed',
        ...(separateFromBookIds
          ? {
              resolutionType: 'separate' as const,
              resolutionLibraryId: source.libraryId,
              resolutionConflictBookIds: separateFromBookIds,
              resolvedAt: null,
            }
          : {}),
      });
      return 'failed';
    }
  }

  private async processSelected(
    collectionId: number,
    discoveryIds: number[],
    user: MetadataOnlyRequester,
    expectedStatus: 'pending' | 'failed',
    confirmations: Array<{ discoveryId: number; bookId?: number; separateFromBookIds?: number[] }> = [],
  ) {
    const ids = [...new Set(discoveryIds)];
    if (ids.length > 100) throw new ConflictException('At most 100 discoveries can be processed at once');
    const confirmationById = new Map(confirmations.map((confirmation) => [confirmation.discoveryId, confirmation]));
    if (confirmations.some(({ discoveryId }) => !ids.includes(discoveryId))) {
      throw new BadRequestException('A confirmation must refer to a selected discovery');
    }
    if (
      confirmationById.size !== confirmations.length ||
      confirmations.some(({ bookId, separateFromBookIds }) => (bookId == null) === (separateFromBookIds == null))
    ) {
      throw new BadRequestException('Each confirmation must select an existing book or a separate book');
    }
    const locked = await this.repo.withDiscoveryLock(collectionId, async () => {
      const [source] = await this.repo.findCollectionSourceAndOwner(collectionId);
      if (!source || source.libraryId == null) throw new NotFoundException('Collection not found');
      await this.libraryService.verifyAccessLevel(user, source.libraryId, 'editor');
      let added = 0;
      let pending = 0;
      let failed = 0;
      for (const discoveryId of ids) {
        const [discovery] = await this.repo.findDiscoveryById(collectionId, discoveryId);
        if (!discovery) throw new NotFoundException('Discovery not found');
        if (discovery.status !== expectedStatus) {
          if (discovery.status === 'added') {
            added += 1;
            continue;
          }
          throw new ConflictException(`Discovery is not ${expectedStatus}`);
        }
        const confirmation = confirmationById.get(discoveryId);
        const savedSeparateDecision =
          !confirmation && discovery.status === 'failed' && discovery.resolutionType === 'separate' && !discovery.resolvedAt
            ? (discovery.resolutionConflictBookIds ?? undefined)
            : undefined;
        const outcome = await this.addCandidate(source, discoveryId, discovery.candidate, {
          contentFilters: requesterContentFilters(user),
          confirmedBookId: confirmation?.bookId,
          separateFromBookIds: confirmation?.separateFromBookIds ?? savedSeparateDecision,
          expectedStatus,
        });
        if (outcome === 'added') added += 1;
        else if (outcome === 'failed') failed += 1;
        else pending += 1;
      }
      return { added, pending, failed };
    });
    if (!locked.locked) throw new ConflictException('A discovery check is already running for this collection');
    return locked.result;
  }

  private async recordFailure(source: CollectionSource, message: string) {
    const now = new Date();
    await this.repo.updateDiscoveryCheck(source.collectionId, {
      nextDiscoveryAt: new Date(now.getTime() + FAILURE_RETRY_DELAY_MS),
      lastDiscoveryStatus: 'failed',
      lastDiscoveryError: sanitizeLogValue(message),
    });
    return { outcome: 'failed' as const, discovered: 0, autoAdded: 0, lastDiscoveryAt: null };
  }
}
