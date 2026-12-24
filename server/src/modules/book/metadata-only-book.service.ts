import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import type { LibraryScopeSubject } from '../../common/library-scope/library-scope.service';
import type { ContentFilterRules } from '@bookorbit/types';
import { authors, bookAuthors, bookMetadata, bookProviderIds, bookSeries, bookSeriesMemberships } from '../../db/schema';
import { refreshSortTitlesForBooks } from '../../db/book-sort-title';
import { readBoundedBytes } from '../../common/utils/bounded-response';
import { normalizeMetadataText } from '../../common/utils/metadata-text-normalize.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { safeFetchFollowingRedirects } from '../../common/utils/safe-fetch';
import { withDeadline } from '../../common/utils/with-deadline.utils';
import { LibraryService } from '../library/library.service';
import { BookCoverStore } from '../book-cover-store/book-cover-store.service';
import { openCoverImage } from '../metadata/lib/cover';
import type { CreateMetadataOnlyBookDto } from './dto/create-metadata-only-book.dto';
import { findMetadataOnlyIdentityMatches, type IdentityResult } from './metadata-only-identity';

type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type ResolvedMetadataOnlyBook = { bookId: number; outcome: 'added' | 'reused' };
export type MetadataOnlyCreateSummary = {
  bookId: number;
  outcome: 'added' | 'reused' | 'skipped' | 'failed' | 'ambiguous';
  candidates?: number[];
};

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
    user: LibraryScopeSubject,
    options?: { separateFromBookIds: number[] },
  ): Promise<MetadataOnlyCreateSummary> {
    await this.libraryService.verifyAccessLevel(user, dto.libraryId, 'editor');
    const result = await this.db.transaction((tx) => this.createInTransaction(tx, dto, options));
    await this.finishCreate(dto, result);
    return result;
  }

  async finishCreate(dto: CreateMetadataOnlyBookDto, result: MetadataOnlyCreateSummary): Promise<void> {
    if (result.outcome === 'added' && dto.coverUrl) await this.downloadCover(result.bookId, dto.coverUrl);
  }

  /** The caller must verify editor access to dto.libraryId before opening the transaction. */
  async createInTransaction(tx: Tx, dto: CreateMetadataOnlyBookDto, options?: { separateFromBookIds: number[] }): Promise<ResolvedMetadataOnlyBook> {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('title is required');

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('bookorbit.metadata_only'), ${dto.libraryId})`);
    const identity = (await findMetadataOnlyIdentityMatches(tx, [dto]))[0]!;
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
        code: 'AMBIGUOUS_METADATA_ONLY_BOOK',
        message: 'Existing matches changed; review them again',
        candidates: potentialMatches,
        overflow: identity.overflow,
      });
    }
    if (!identity.overflow && identity.matches.length === 1 && confirmed.length === 1) {
      return { bookId: confirmed[0]!.bookId, outcome: 'reused' as const };
    }
    if (
      identity.overflow ||
      (potentialMatches.length > 0 && !separateConfirmed && !(potentialMatches.length === 1 && dto.confirmAmbiguous === true))
    ) {
      throw new ConflictException({
        code: 'AMBIGUOUS_METADATA_ONLY_BOOK',
        message: 'Ambiguous existing book match',
        candidates: potentialMatches,
        overflow: identity.overflow,
      });
    }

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
      const normalizedName = normalizeMetadataText(dto.series.name) ?? dto.series.name.trim().toLowerCase();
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

    const providerEntries = Object.entries(dto.providerIdentifiers ?? {}).filter(([, value]) => value.trim());
    if (providerEntries.length > 0) {
      await tx.insert(bookProviderIds).values(
        providerEntries.map(([provider, externalId]) => ({
          bookId: book.id,
          provider: provider.slice(0, 32),
          externalId: externalId.trim().slice(0, 512),
        })),
      );
    }

    return { bookId: book.id, outcome: 'added' as const };
  }

  async createBatch(
    items: CreateMetadataOnlyBookDto[],
    user: LibraryScopeSubject,
    options?: { separateFromBookIds: number[] },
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
              const { code, candidates, overflow } = response as { code?: string; candidates?: number[]; overflow?: boolean };
              if (code === 'AMBIGUOUS_METADATA_ONLY_BOOK' || candidates?.length || overflow) {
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
