import { and, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ContentFilterRules } from '@bookorbit/types';

import type * as schema from '../../db/schema';
import { authorsAgree } from '../../common/text-match/author-match';
import { canonicalIsbn13, isbn10FromIsbn13, normalizeMetadataIsbn } from '../../common/text-match/isbn-normalize';
import { normalizeTitleText, scoreTitleMatch, symmetricTitleSimilarity, TITLE_MATCH_SCORES } from '../../common/text-match/title-match';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { normalizeMetadataTextKey, normalizeMetadataTextKeySql } from '../../common/utils/metadata-text-normalize.utils';
import type { CreateMetadataOnlyBookDto } from './dto/create-metadata-only-book.dto';

type Db = NodePgDatabase<typeof schema>;
const MAX_MATCHES = 100;
const MIN_FUZZY_TITLE_SIMILARITY = 0.85;

export type IdentityMatch = {
  bookId: number;
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesIndex: string | null;
  publishedYear: number | null;
  hasFiles: boolean;
  reasons: string[];
  confirmed: boolean;
};

export type IdentityResult = {
  matches: IdentityMatch[];
  overflow: boolean;
};

type MatchRow = {
  input_index: number;
  book_id: number;
  title: string;
  subtitle: string | null;
  authors: string[];
  series_name: string | null;
  series_index: string | null;
  published_year: number | null;
  isbn10: string | null;
  isbn13: string | null;
  has_files: boolean;
  provider_match: boolean;
  provider_conflict: boolean;
};

function isbnForms(isbns: string[]): string[] {
  return [
    ...new Set(
      isbns.flatMap((value) => {
        const normalized = normalizeMetadataIsbn(value);
        const canonical = canonicalIsbn13(value);
        return [normalized, canonical, isbn10FromIsbn13(canonical)].filter((item): item is string => !!item);
      }),
    ),
  ];
}

/**
 * Uses the existing trigram title index for bounded retrieval; the shared title and author
 * comparators decide whether a retrieved record is credible evidence, not an automatic merge.
 */
export async function findMetadataOnlyIdentityMatches(
  db: Db,
  inputs: ReadonlyArray<CreateMetadataOnlyBookDto>,
  options?: { metadataOnly?: boolean; includeSourceOnly?: boolean; contentFilters?: ContentFilterRules },
): Promise<IdentityResult[]> {
  if (inputs.length === 0) return [];
  const filters = options?.contentFilters ? buildContentFilterClauses(options.contentFilters, db) : [];
  const isVisible = (bookId: SQL) =>
    filters.length === 0 ? sql`true` : sql`EXISTS (SELECT 1 FROM books WHERE books.id = ${bookId} AND ${and(...filters)})`;
  const wanted = inputs.map((input, index) => ({
    input_index: index,
    library_id: input.libraryId,
    metadata_only: options?.metadataOnly === true,
    include_source_only: options?.includeSourceOnly === true,
    authors: input.authors.map(normalizeMetadataTextKey).filter((value): value is string => value !== null),
    series_name: normalizeMetadataTextKey(input.series?.name),
    title: input.title.trim(),
    titles: [input.title, ...(input.alternateTitles ?? [])].map((title) => title.trim()).filter(Boolean),
    isbns: isbnForms(input.isbns ?? []).flatMap((isbn) => (isbn.endsWith('X') ? [isbn, isbn.toLowerCase()] : [isbn])),
    providers: input.providerIdentifiers ?? {},
  }));
  const { rows } = await db.execute<MatchRow>(sql`
    SELECT wanted.input_index, hit.*,
      ARRAY(SELECT a.name FROM book_authors ba JOIN authors a ON a.id = ba.author_id
        WHERE ba.book_id = hit.book_id ORDER BY ba.display_order, a.id LIMIT 65) AS authors,
      EXISTS (SELECT 1 FROM book_files f WHERE f.book_id = hit.book_id) AS has_files,
      EXISTS (SELECT 1 FROM book_provider_ids p JOIN jsonb_each_text(wanted.providers) i ON i.key = p.provider AND i.value = p.external_id
        WHERE p.book_id = hit.book_id) AS provider_match,
      EXISTS (SELECT 1 FROM book_provider_ids p JOIN jsonb_each_text(wanted.providers) i ON i.key = p.provider AND i.value <> p.external_id
        WHERE p.book_id = hit.book_id) AS provider_conflict
    FROM jsonb_to_recordset(${JSON.stringify(wanted)}::jsonb)
      AS wanted(input_index integer, library_id integer, metadata_only boolean, include_source_only boolean, authors jsonb,
        series_name text, title text, titles jsonb, isbns jsonb, providers jsonb)
    CROSS JOIN LATERAL (
      SELECT b.id AS book_id, m.title, m.subtitle, m.series_name, m.series_index,
        m.published_year, m.isbn10, m.isbn13
      FROM (
        SELECT title_hits.book_id
        FROM jsonb_array_elements_text(wanted.titles) AS t(title)
        CROSS JOIN LATERAL (
          SELECT bm.book_id
          FROM book_metadata bm JOIN books tb ON tb.id = bm.book_id
          WHERE tb.library_id = wanted.library_id
            AND (NOT wanted.metadata_only OR (tb.library_folder_id IS NULL AND tb.folder_path IS NULL))
            AND ${isVisible(sql`tb.id`)}
            AND (
            public.bookorbit_unaccent(bm.title) % public.bookorbit_unaccent(t.title)
            OR public.bookorbit_unaccent(t.title) <% public.bookorbit_unaccent(bm.title)
          )
          LIMIT ${MAX_MATCHES + 1}
        ) title_hits
        UNION
        (SELECT bm.book_id FROM book_metadata bm JOIN books ib ON ib.id = bm.book_id
        WHERE ib.library_id = wanted.library_id
          AND (NOT wanted.metadata_only OR (ib.library_folder_id IS NULL AND ib.folder_path IS NULL))
          AND ${isVisible(sql`ib.id`)}
          AND (bm.isbn10 IN (SELECT jsonb_array_elements_text(wanted.isbns))
            OR bm.isbn13 IN (SELECT jsonb_array_elements_text(wanted.isbns)))
        LIMIT ${MAX_MATCHES + 1})
        UNION
        (SELECT p.book_id FROM book_provider_ids p JOIN books pb ON pb.id = p.book_id
          JOIN jsonb_each_text(wanted.providers) i ON i.key = p.provider AND i.value = p.external_id
        WHERE pb.library_id = wanted.library_id
          AND (NOT wanted.metadata_only OR (pb.library_folder_id IS NULL AND pb.folder_path IS NULL))
          AND ${isVisible(sql`pb.id`)}
        LIMIT ${MAX_MATCHES + 1})
        UNION
        (SELECT bm.book_id
        FROM jsonb_array_elements_text(wanted.authors) author_input(name)
        JOIN authors a ON ${normalizeMetadataTextKeySql(sql`a.name`)} = author_input.name
        JOIN book_authors ba ON ba.author_id = a.id
        JOIN book_metadata bm ON bm.book_id = ba.book_id
        JOIN books sb ON sb.id = bm.book_id
        WHERE wanted.include_source_only AND wanted.series_name IS NOT NULL
          AND ${normalizeMetadataTextKeySql(sql`bm.series_name`)} = wanted.series_name
          AND sb.library_id = wanted.library_id
          AND (NOT wanted.metadata_only OR (sb.library_folder_id IS NULL AND sb.folder_path IS NULL))
          AND ${isVisible(sql`sb.id`)}
        LIMIT ${MAX_MATCHES + 1})
      ) candidates
      JOIN books b ON b.id = candidates.book_id AND b.library_id = wanted.library_id
      JOIN book_metadata m ON m.book_id = b.id
      ORDER BY b.id
      LIMIT ${MAX_MATCHES + 1}
    ) hit
  `);
  const results: IdentityResult[] = inputs.map(() => ({ matches: [], overflow: false }));
  const counts = inputs.map(() => 0);
  for (const row of rows) {
    const input = inputs[row.input_index];
    const result = results[row.input_index];
    if (!input || !result) continue;
    counts[row.input_index]! += 1;
    if (counts[row.input_index]! > MAX_MATCHES) {
      result.overflow = true;
      continue;
    }
    const titles = [input.title, ...(input.alternateTitles ?? [])];
    const exactTitle = titles.some((title) => normalizeTitleText(title) === normalizeTitleText(row.title ?? ''));
    const titleScore = Math.max(
      ...titles.flatMap((title) => [
        scoreTitleMatch(title, row.title ?? ''),
        row.subtitle ? scoreTitleMatch(title, `${row.title}: ${row.subtitle}`) : 0,
      ]),
    );
    const authorAgreement =
      input.authors.length === 0 || row.authors.length === 0
        ? null
        : input.authors.some((name) => authorsAgree(name, row.authors) === true)
          ? true
          : row.authors.length > 64
            ? null
            : false;
    const seriesMatch = !!input.series?.name && normalizeMetadataTextKey(input.series.name) === normalizeMetadataTextKey(row.series_name);
    const candidateIsbns = new Set(isbnForms(input.isbns ?? []));
    const existingIsbns = isbnForms([row.isbn10 ?? '', row.isbn13 ?? '']);
    const isbnMatch = existingIsbns.some((isbn) => candidateIsbns.has(isbn));
    const isbnConflict = candidateIsbns.size > 0 && existingIsbns.length > 0 && !isbnMatch;
    const inputPosition = input.series?.position?.trim();
    const existingPosition = row.series_index?.trim();
    const distinctNumberedVolumes =
      seriesMatch &&
      !!inputPosition &&
      !!existingPosition &&
      /^\d+$/.test(inputPosition) &&
      /^\d+$/.test(existingPosition) &&
      inputPosition !== existingPosition &&
      titles.some((title) => {
        const left = normalizeTitleText(title);
        const right = normalizeTitleText(row.title ?? '');
        const leftSuffix = ` ${inputPosition}`;
        const rightSuffix = ` ${existingPosition}`;
        return left.endsWith(leftSuffix) && right.endsWith(rightSuffix) && left.slice(0, -leftSuffix.length) === right.slice(0, -rightSuffix.length);
      });
    const similarTitle =
      titleScore >= TITLE_MATCH_SCORES.tokenOverlap ||
      titles.some((title) => symmetricTitleSimilarity(title, row.title ?? '') >= MIN_FUZZY_TITLE_SIMILARITY);
    const credible =
      row.provider_match ||
      isbnMatch ||
      exactTitle ||
      (similarTitle && !distinctNumberedVolumes && (authorAgreement !== false || seriesMatch)) ||
      (options?.includeSourceOnly === true && authorAgreement === true && seriesMatch && !distinctNumberedVolumes);
    if (!credible) continue;
    const reasons = [
      ...(row.provider_match ? ['provider'] : []),
      ...(isbnMatch ? ['isbn'] : []),
      ...(exactTitle ? ['title'] : similarTitle ? ['similar-title'] : []),
      ...(authorAgreement ? ['author'] : []),
      ...(seriesMatch ? ['series'] : []),
    ];
    const yearConflict = input.publishedYear != null && row.published_year != null && input.publishedYear !== row.published_year;
    const positionConflict = input.series?.position && row.series_index && input.series.position !== row.series_index;
    const compatible =
      !row.provider_conflict &&
      !isbnConflict &&
      !yearConflict &&
      !positionConflict &&
      authorAgreement !== false &&
      !(row.authors.length > 64 && authorAgreement === null) &&
      (exactTitle || similarTitle);
    result.matches.push({
      bookId: row.book_id,
      title: row.title ?? '',
      authors: row.authors.slice(0, 64),
      seriesName: row.series_name,
      seriesIndex: row.series_index,
      publishedYear: row.published_year,
      hasFiles: row.has_files,
      reasons,
      confirmed: compatible && (row.provider_match || isbnMatch),
    });
  }

  const linkedInputs = results.flatMap((result, index) =>
    result.matches.length && !result.overflow
      ? [
          {
            input_index: index,
            library_id: inputs[index]!.libraryId,
            metadata_only: options?.metadataOnly === true,
            book_ids: result.matches.map((match) => match.bookId),
          },
        ]
      : [],
  );
  if (linkedInputs.length === 0) return results;
  const linked = await db.execute<MatchRow>(sql`
    SELECT wanted.input_index, b.id AS book_id, m.title, m.subtitle, m.series_name, m.series_index,
      m.published_year, m.isbn10, m.isbn13,
      ARRAY(SELECT a.name FROM book_authors ba JOIN authors a ON a.id = ba.author_id
        WHERE ba.book_id = b.id ORDER BY ba.display_order, a.id LIMIT 64) AS authors,
      EXISTS (SELECT 1 FROM book_files f WHERE f.book_id = b.id) AS has_files,
      false AS provider_match, false AS provider_conflict
    FROM jsonb_to_recordset(${JSON.stringify(linkedInputs)}::jsonb)
      AS wanted(input_index integer, library_id integer, metadata_only boolean, book_ids jsonb)
    CROSS JOIN LATERAL (
      SELECT DISTINCT target.book_id
      FROM book_links source
      JOIN book_links target ON target.group_id = source.group_id
      JOIN books linked_book ON linked_book.id = target.book_id AND linked_book.library_id = wanted.library_id
      WHERE source.book_id IN (SELECT value::integer FROM jsonb_array_elements_text(wanted.book_ids))
        AND (NOT wanted.metadata_only OR (linked_book.library_folder_id IS NULL AND linked_book.folder_path IS NULL))
        AND ${isVisible(sql`linked_book.id`)}
      LIMIT ${MAX_MATCHES + 1}
    ) linked_books
    JOIN books b ON b.id = linked_books.book_id
    JOIN book_metadata m ON m.book_id = b.id
  `);
  for (const row of linked.rows) {
    const result = results[row.input_index];
    if (!result || result.matches.some((match) => match.bookId === row.book_id)) continue;
    if (result.matches.length >= MAX_MATCHES) {
      result.overflow = true;
      continue;
    }
    result.matches.push({
      bookId: row.book_id,
      title: row.title,
      authors: row.authors,
      seriesName: row.series_name,
      seriesIndex: row.series_index,
      publishedYear: row.published_year,
      hasFiles: row.has_files,
      reasons: ['linked-edition'],
      confirmed: false,
    });
  }
  return results;
}
