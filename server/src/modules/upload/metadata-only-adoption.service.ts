import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { MetadataOnlyAdoptionCandidate, UploadAdoptionPreview } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { authors, bookAuthors, bookMetadata, bookProviderIds, books } from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { normalizeMetadataTextKey } from '../../common/utils/metadata-text-normalize.utils';
import { LibraryService } from '../library/library.service';
import { MetadataExtractionService } from '../metadata/metadata-extraction.service';

type Db = NodePgDatabase<typeof schema>;

function normalizeIsbn(value: string | null | undefined): string | null {
  const normalized = value?.replace(/[^0-9X]/gi, '').toUpperCase();
  return normalized || null;
}

@Injectable()
export class MetadataOnlyAdoptionService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly extraction: MetadataExtractionService,
    private readonly libraryService: LibraryService,
  ) {}

  async findCandidates(libraryId: number, absolutePath: string, format: string, user: RequestUser): Promise<UploadAdoptionPreview> {
    await this.libraryService.verifyAccess(user, libraryId);
    const extracted = await this.extraction.extract(absolutePath, format, { cover: false });
    const file = {
      title: extracted?.title ?? null,
      authors: (extracted?.authors ?? []).map((author) => author.name).filter(Boolean),
      seriesName: extracted?.seriesName ?? null,
      publishedYear: extracted?.publishedYear ?? null,
    };

    if (!extracted) return { file, candidates: [] };

    const providerIds: Array<{ provider: string; externalId: string }> = [
      ['googleBooks', extracted.googleBooksId],
      ['goodreads', extracted.goodreadsId],
      ['amazon', extracted.amazonId],
      ['hardcover', extracted.hardcoverId],
      ['openLibrary', extracted.openLibraryId],
      ['kobo', extracted.koboId],
      ['comicvine', extracted.comicvineId],
      ['ranobedb', extracted.ranobedbId],
      ['lubimyczytac', extracted.lubimyczytacId],
      ['aladin', extracted.aladinId],
      ['itunes', extracted.itunesId],
      ['audible', extracted.audibleId],
      ['librofm', extracted.librofmId],
    ]
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim().length > 0)
      .map(([provider, externalId]) => ({ provider, externalId: externalId.trim() }));

    const providerBookIds =
      providerIds.length === 0
        ? []
        : await this.db
            .selectDistinct({ bookId: bookProviderIds.bookId })
            .from(bookProviderIds)
            .innerJoin(books, eq(books.id, bookProviderIds.bookId))
            .where(
              and(
                eq(books.libraryId, libraryId),
                isNull(books.libraryFolderId),
                isNull(books.folderPath),
                or(
                  ...providerIds.map(({ provider, externalId }) =>
                    and(eq(bookProviderIds.provider, provider), eq(bookProviderIds.externalId, externalId)),
                  )!,
                ),
              ),
            )
            .limit(50)
            .then((rows) => rows.map((row) => row.bookId));

    const predicates: SQL[] = [];
    if (providerBookIds.length > 0) predicates.push(inArray(books.id, providerBookIds));
    if (file.title) predicates.push(sql`lower(btrim(${bookMetadata.title})) = ${file.title.trim().toLowerCase()}`);
    const isbns = [extracted.isbn10, extracted.isbn13].map(normalizeIsbn).filter((value): value is string => value !== null);
    if (isbns.length > 0) {
      predicates.push(
        or(
          inArray(sql`regexp_replace(upper(coalesce(${bookMetadata.isbn10}, '')), '[^0-9X]', '', 'g')`, isbns),
          inArray(sql`regexp_replace(upper(coalesce(${bookMetadata.isbn13}, '')), '[^0-9X]', '', 'g')`, isbns),
        )!,
      );
    }
    const authorNames = extracted.authors.map((author) => author.name.trim().toLowerCase()).filter((name) => name.length > 0);
    if (authorNames.length > 0) predicates.push(inArray(sql`lower(btrim(${authors.name}))`, authorNames));
    if (file.seriesName) predicates.push(sql`lower(btrim(${bookMetadata.seriesName})) = ${file.seriesName.trim().toLowerCase()}`);
    if (predicates.length === 0) return { file, candidates: [] };

    const rows = await this.db
      .select({
        bookId: books.id,
        title: bookMetadata.title,
        isbn10: bookMetadata.isbn10,
        isbn13: bookMetadata.isbn13,
        seriesName: bookMetadata.seriesName,
        publishedYear: bookMetadata.publishedYear,
        authorName: authors.name,
      })
      .from(books)
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .leftJoin(bookAuthors, eq(bookAuthors.bookId, books.id))
      .leftJoin(authors, eq(authors.id, bookAuthors.authorId))
      .where(and(eq(books.libraryId, libraryId), isNull(books.libraryFolderId), isNull(books.folderPath), or(...predicates)!))
      .limit(200);

    const grouped = new Map<number, (typeof rows)[number] & { authorNames: string[] }>();
    for (const row of rows) {
      const current = grouped.get(row.bookId);
      if (current) {
        if (row.authorName && !current.authorNames.includes(row.authorName)) current.authorNames.push(row.authorName);
      } else {
        grouped.set(row.bookId, { ...row, authorNames: row.authorName ? [row.authorName] : [] });
      }
    }

    const fileTitle = normalizeMetadataTextKey(file.title);
    const fileAuthors = new Set(file.authors.map(normalizeMetadataTextKey).filter((value): value is string => value !== null));
    const fileSeries = normalizeMetadataTextKey(file.seriesName);
    const extractedIsbns = new Set(isbns);
    const candidates = [...grouped.values()]
      .map((row): MetadataOnlyAdoptionCandidate | null => {
        const reasons: string[] = [];
        const providerMatch = providerBookIds.includes(row.bookId);
        const isbnMatch = [normalizeIsbn(row.isbn10), normalizeIsbn(row.isbn13)].some((value) => value !== null && extractedIsbns.has(value));
        const titleMatch = fileTitle !== null && normalizeMetadataTextKey(row.title) === fileTitle;
        const authorMatch = row.authorNames.some((name) => {
          const authorKey = normalizeMetadataTextKey(name);
          return authorKey !== null && fileAuthors.has(authorKey);
        });
        const seriesMatch = fileSeries !== null && normalizeMetadataTextKey(row.seriesName) === fileSeries;
        const yearMatch = file.publishedYear !== null && row.publishedYear === file.publishedYear;

        if (providerMatch) reasons.push('provider identifier');
        if (isbnMatch) reasons.push('ISBN');
        if (titleMatch) reasons.push('title');
        if (authorMatch) reasons.push('author');
        if (seriesMatch) reasons.push('series');
        if (yearMatch) reasons.push('publication year');

        if (!providerMatch && !isbnMatch && !titleMatch && !(authorMatch && seriesMatch)) return null;
        const highConfidence =
          providerMatch || (isbnMatch && (titleMatch || authorMatch)) || (titleMatch && authorMatch && (seriesMatch || yearMatch));
        return {
          bookId: row.bookId,
          title: row.title,
          authors: row.authorNames,
          seriesName: row.seriesName,
          publishedYear: row.publishedYear,
          confidence: highConfidence ? 'high' : 'possible',
          reasons,
        };
      })
      .filter((candidate): candidate is MetadataOnlyAdoptionCandidate => candidate !== null)
      .sort((a, b) => Number(b.confidence === 'high') - Number(a.confidence === 'high') || a.bookId - b.bookId);

    return { file, candidates };
  }
}
