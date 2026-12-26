import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import type { LibraryScopeSubject } from '../../common/library-scope/library-scope.service';
import type { ContentFilterRules } from '@bookorbit/types';
import { authors, bookAuthors, bookMetadata, bookProviderIds, bookSeries, bookSeriesMemberships } from '../../db/schema';
import { refreshSortTitlesForBooks } from '../../db/book-sort-title';
import { cloudHooks } from '../../common/cloud-hooks';
import { readBoundedBytes } from '../../common/utils/bounded-response';
import { normalizeMetadataTextKey } from '../../common/utils/metadata-text-normalize.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { safeFetchFollowingRedirects } from '../../common/utils/safe-fetch';
import { withDeadline } from '../../common/utils/with-deadline.utils';
import { LibraryService } from '../library/library.service';
import { BookCoverStore } from '../book-cover-store/book-cover-store.service';
import { openCoverImage } from '../metadata/lib/cover';
import type { CreateMetadataOnlyBookDto } from './dto/create-metadata-only-book.dto';
import { findMetadataOnlyIdentityMatches, type IdentityResult } from './metadata-only-identity';
import { splitProviderIdentifiers } from './metadata-only-provider-ids';

type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Who a metadata-only book is added for: their library access and the books they may not see. */
export type MetadataOnlyRequester = LibraryScopeSubject & Pick<RequestUser, 'contentFilters'>;
type CreateOptions = { separateFromBookIds?: number[]; contentFilters?: ContentFilterRules };
type ResolvedMetadataOnlyBook = { bookId: number; outcome: 'added' | 'reused' };
export type MetadataOnlyCreateSummary = {
  bookId: number;
  outcome: 'added' | 'reused' | 'skipped' | 'failed' | 'ambiguous';
  candidates?: number[];
};

export const METADATA_ONLY_BOOK_UNAVAILABLE = 'METADATA_ONLY_BOOK_UNAVAILABLE';

/** The rules that hide books from this requester; none for a superuser. */
export function requesterContentFilters(user: MetadataOnlyRequester): ContentFilterRules | undefined {
  return user.isSuperuser ? undefined : user.contentFilters;
}

const BATCH_SIZE = 50;
const COVER_TIMEOUT_MS = 10_000;
const COVER_MAX_BYTES = 20 * 1024 * 1024;
const COVER_MAX_REDIRECTS = 5;

@Injectable()
export class MetadataOnlyBookService {
  private readonly logger = new Logger(MetadataOnlyBookService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly libraryService: LibraryService,
    private readonly coverStore: BookCoverStore,
  ) {}

  async findIdentityMatches(
    items: ReadonlyArray<CreateMetadataOnlyBookDto>,
    options?: { metadataOnly?: boolean; includeSourceOnly?: boolean; contentFilters?: ContentFilterRules },
  ): Promise<IdentityResult[]> {
    return findMetadataOnlyIdentityMatches(this.db, items, options);
  }

  private async downloadCover(bookId: number, coverUrl: string): Promise<void> {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), COVER_TIMEOUT_MS);
    this.logger.debug(`[metadata_only.cover] [start] bookId=${bookId} - cover download started`);
    try {
      const response = await withDeadline(
        safeFetchFollowingRedirects(
          coverUrl.trim(),
          { signal: controller.signal, headers: { Accept: 'image/*' } },
          { maxRedirects: COVER_MAX_REDIRECTS, pinResolvedAddress: true, responseTimeoutMs: COVER_TIMEOUT_MS },
        ),
        controller.signal,
      );
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw new BadRequestException(`Cover request failed with HTTP ${response.status}`);
      }
      const bytes = await withDeadline(readBoundedBytes(response, COVER_MAX_BYTES), controller.signal);
      const image = await openCoverImage(bytes, 'error').metadata();
      if (!image.format || image.format === 'svg' || !image.width || !image.height) throw new BadRequestException('Invalid cover image');
      const saved = await this.coverStore.saveExtracted(bookId, 'ebook', bytes, { origin: 'provider', overwrite: true });
      this.logger.debug(
        `[metadata_only.cover] [end] bookId=${bookId} durationMs=${Date.now() - startedAt} bytes=${bytes.length} saved=${saved} - cover download completed`,
      );
    } catch (error) {
      const errorClass = error instanceof Error ? error.name : 'Error';
      this.logger.warn(
        `[metadata_only.cover] [fail] bookId=${bookId} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="cover retrieval failed" - cover download failed`,
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  async create(
    dto: CreateMetadataOnlyBookDto,
    user: MetadataOnlyRequester,
    options?: Pick<CreateOptions, 'separateFromBookIds'>,
  ): Promise<MetadataOnlyCreateSummary> {
    await this.libraryService.verifyAccessLevel(user, dto.libraryId, 'editor');
    const result = await this.db.transaction((tx) =>
      this.createInTransaction(tx, dto, { ...options, contentFilters: requesterContentFilters(user) }),
    );
    await this.finishCreate(dto, result);
    return result;
  }

  async finishCreate(dto: CreateMetadataOnlyBookDto, result: MetadataOnlyCreateSummary): Promise<void> {
    if (result.outcome === 'added') await cloudHooks.bookCreated(result.bookId);
    if (result.outcome === 'added' && dto.coverUrl) await this.downloadCover(result.bookId, dto.coverUrl);
  }

  /**
   * The caller must verify editor access to dto.libraryId before opening the transaction, and pass
   * the content filters of whoever the book is added for, so no hidden book is matched or named.
   */
  async createInTransaction(tx: Tx, dto: CreateMetadataOnlyBookDto, options?: CreateOptions): Promise<ResolvedMetadataOnlyBook> {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('title is required');

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('bookorbit.metadata_only'), ${dto.libraryId})`);
    const contentFilters = options?.contentFilters;
    const identity = (await findMetadataOnlyIdentityMatches(tx, [dto], { contentFilters }))[0]!;
    const potentialMatches = identity.matches.map((match) => match.bookId);
    const confirmed = identity.matches.filter((match) => match.confirmed);
    if (dto.confirmedBookId != null) {
      if (identity.overflow || !potentialMatches.includes(dto.confirmedBookId))
        throw new ConflictException('Confirmed book is not a matching candidate');
      return { bookId: dto.confirmedBookId, outcome: 'reused' as const };
    }
    const separateIds = options?.separateFromBookIds;
    const separateConfirmed =
      separateIds !== undefined &&
      !identity.overflow &&
      confirmed.length === 0 &&
      potentialMatches.length > 0 &&
      separateIds.length === potentialMatches.length &&
      potentialMatches.every((bookId) => separateIds.includes(bookId));
    if (separateIds !== undefined && !separateConfirmed) {
      throw new ConflictException({
        errorCode: 'AMBIGUOUS_METADATA_ONLY_BOOK',
        message: 'Existing matches changed; review them again',
        candidates: potentialMatches,
        overflow: identity.overflow,
      });
    }
    const chosenAsSeparate = dto.separateBook === true && confirmed.length <= 1;
    if (!identity.overflow && confirmed.length === 1 && (identity.matches.length === 1 || chosenAsSeparate)) {
      return { bookId: confirmed[0]!.bookId, outcome: 'reused' as const };
    }
    if (
      identity.overflow ||
      (potentialMatches.length > 0 && !separateConfirmed && !chosenAsSeparate && !(potentialMatches.length === 1 && dto.confirmAmbiguous === true))
    ) {
      throw new ConflictException({
        errorCode: 'AMBIGUOUS_METADATA_ONLY_BOOK',
        message: 'Ambiguous existing book match',
        candidates: potentialMatches,
        overflow: identity.overflow,
      });
    }

    if (contentFilters) await this.assertNoHiddenDuplicate(tx, dto);

    const providerIds = splitProviderIdentifiers(dto.providerIdentifiers);
    const result = await tx.execute(
      sql<{
        id: number;
      }>`INSERT INTO books (library_id, library_folder_id, folder_path, status) VALUES (${dto.libraryId}, NULL, NULL, 'present') RETURNING id`,
    );
    const insertedBook = (result as unknown as { rows?: Array<{ id: number }> }).rows?.[0];
    if (!insertedBook) throw new BadRequestException('Failed to create metadata-only book');
    const book = { id: insertedBook.id };

    let seriesId: number | null = null;
    if (dto.series?.name) {
      const normalizedName = normalizeMetadataTextKey(dto.series.name) ?? dto.series.name;
      const [series] = await tx
        .insert(bookSeries)
        .values({ name: dto.series.name.trim(), normalizedName })
        .onConflictDoNothing({ target: [bookSeries.normalizedName, bookSeries.kind] })
        .returning({ id: bookSeries.id });
      if (series) {
        seriesId = series.id;
      } else {
        const [existingSeries] = await tx
          .select({ id: bookSeries.id })
          .from(bookSeries)
          .where(and(eq(bookSeries.normalizedName, normalizedName), eq(bookSeries.kind, 'books')))
          .limit(1);
        seriesId = existingSeries?.id ?? null;
      }
    }

    await tx.insert(bookMetadata).values({
      bookId: book.id,
      title,
      description: dto.description?.trim() || null,
      publishedDate: dto.publishedDate ?? null,
      publishedYear: dto.publishedYear ?? null,
      publisher: dto.publisher?.trim() || null,
      language: dto.language?.trim() || null,
      isbn10: dto.isbns?.find((isbn) => isbn.replace(/[^0-9Xx]/g, '').length === 10) ?? null,
      isbn13: dto.isbns?.find((isbn) => isbn.replace(/[^0-9Xx]/g, '').length === 13) ?? null,
      seriesId,
      seriesName: dto.series?.name.trim() ?? null,
      seriesIndex: dto.series?.position ?? null,
      coverSource: dto.coverUrl ? 'extracted' : null,
      ...providerIds.columns,
    });
    await refreshSortTitlesForBooks(tx, [book.id]);

    for (const [index, authorName] of dto.authors.entries()) {
      const name = authorName.trim();
      if (!name) continue;
      const [author] = await tx
        .insert(authors)
        .values({ name, sortName: name })
        .onConflictDoNothing({ target: authors.name })
        .returning({ id: authors.id });
      let authorId = author?.id;
      if (!authorId) {
        const [existing] = await tx.select({ id: authors.id }).from(authors).where(eq(authors.name, name)).limit(1);
        authorId = existing?.id;
      }
      if (authorId) {
        await tx.insert(bookAuthors).values({ bookId: book.id, authorId, displayOrder: index }).onConflictDoNothing();
      }
    }

    if (seriesId) {
      await tx.insert(bookSeriesMemberships).values({
        bookId: book.id,
        seriesId,
        seriesIndex: dto.series?.position ?? null,
      });
    }

    const providerEntries = Object.entries(providerIds.external);
    if (providerEntries.length > 0) {
      await tx.insert(bookProviderIds).values(providerEntries.map(([provider, externalId]) => ({ bookId: book.id, provider, externalId })));
    }

    return { bookId: book.id, outcome: 'added' as const };
  }

  /**
   * Runs once nothing visible matched, so any confirmed match left is one the requester may not see.
   * The book is refused rather than duplicated, and the answer says nothing about the hidden one.
   */
  private async assertNoHiddenDuplicate(tx: Tx, dto: CreateMetadataOnlyBookDto): Promise<void> {
    const [all] = await findMetadataOnlyIdentityMatches(tx, [dto]);
    if (!all!.matches.some((match) => match.confirmed)) return;
    throw new ConflictException({ errorCode: METADATA_ONLY_BOOK_UNAVAILABLE, message: 'This book cannot be added to this library' });
  }

  async createBatch(
    items: CreateMetadataOnlyBookDto[],
    user: MetadataOnlyRequester,
    options?: Pick<CreateOptions, 'separateFromBookIds'>,
  ): Promise<MetadataOnlyCreateSummary[]> {
    const summaries: MetadataOnlyCreateSummary[] = [];
    for (let index = 0; index < items.length; index += BATCH_SIZE) {
      const batch = items.slice(index, index + BATCH_SIZE);
      for (const [batchIndex, item] of batch.entries()) {
        try {
          summaries.push(await this.create(item, user, options));
        } catch (error) {
          if (error instanceof ConflictException) {
            const response = error.getResponse();
            if (typeof response === 'object' && response !== null) {
              const { errorCode, candidates, overflow } = response as { errorCode?: string; candidates?: number[]; overflow?: boolean };
              if (errorCode === 'AMBIGUOUS_METADATA_ONLY_BOOK' || candidates?.length || overflow) {
                summaries.push({ bookId: 0, outcome: 'ambiguous', candidates });
                continue;
              }
            }
          }
          const errorClass = error instanceof Error ? error.name : 'Error';
          const errorMessage = sanitizeLogValue(error instanceof Error ? error.message : String(error));
          this.logger.warn(
            `[metadata_only.batch] [fail] batchIndex=${index + batchIndex} errorClass=${errorClass} error="${errorMessage}" - metadata-only item failed`,
          );
          summaries.push({ bookId: 0, outcome: 'failed' });
        }
      }
    }
    return summaries;
  }
}
