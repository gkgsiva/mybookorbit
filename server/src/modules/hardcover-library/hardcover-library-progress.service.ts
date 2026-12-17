import { Injectable } from '@nestjs/common';

import type { HardcoverNextBook, HardcoverSeriesPage } from '@bookorbit/types';

import { HC_STATUS } from './hardcover-library.api';
import { HardcoverLibraryRepository, type SeriesBookRow } from './hardcover-library.repository';

const NEXT_LIMIT = 50;
const DONE = new Set<number>([HC_STATUS.READ, HC_STATUS.DNF]);

const hasFile = (row: SeriesBookRow) => row.status !== null && row.status !== 'missing';

function nextBook(row: SeriesBookRow, reason: HardcoverNextBook['reason']): HardcoverNextBook | null {
  if (row.bookId === null || row.title === null) return null;
  return {
    bookId: row.bookId,
    title: row.title,
    authors: row.authors ?? [],
    seriesName: row.seriesName,
    seriesPosition: row.seriesPosition,
    hasFile: hasFile(row),
    reason,
  };
}

/**
 * What to read next: books you are reading, then for every series you have read a book of, the first
 * book after it that you have not finished, then your Want to read shelf. Books with a file come
 * first within each group. Rows of one series come in series order.
 */
export function pickNext(seriesRows: SeriesBookRow[], statusRows: SeriesBookRow[], limit = NEXT_LIMIT): HardcoverNextBook[] {
  const picked: HardcoverNextBook[] = [];
  const seen = new Set<number>();
  const take = (rows: (HardcoverNextBook | null)[]) => {
    const sorted = rows.filter((b): b is HardcoverNextBook => b !== null && !seen.has(b.bookId));
    sorted.sort((a, b) => Number(b.hasFile) - Number(a.hasFile));
    for (const book of sorted) {
      if (picked.length >= limit || seen.has(book.bookId)) continue;
      seen.add(book.bookId);
      picked.push(book);
    }
  };

  take(statusRows.filter((r) => r.hcStatus === HC_STATUS.READING).map((r) => nextBook(r, 'reading')));

  const byShelf = new Map<number, SeriesBookRow[]>();
  for (const row of seriesRows) byShelf.set(row.shelfId, [...(byShelf.get(row.shelfId) ?? []), row]);
  const continuing: (HardcoverNextBook | null)[] = [];
  for (const rows of byShelf.values()) {
    const lastRead = rows.reduce((at, row, i) => (row.hcStatus === HC_STATUS.READ ? i : at), -1);
    if (lastRead < 0) continue;
    const next = rows.slice(lastRead + 1).find((row) => row.hcStatus === null || !DONE.has(row.hcStatus));
    if (next && next.hcStatus !== HC_STATUS.READING) continuing.push(nextBook(next, 'series'));
  }
  take(continuing);

  take(statusRows.filter((r) => r.hcStatus === HC_STATUS.WANT_TO_READ).map((r) => nextBook(r, 'want_to_read')));
  return picked;
}

/** Reading progress of a Hardcover library: series with the books you have and miss, and what to read next. */
@Injectable()
export class HardcoverLibraryProgressService {
  constructor(private readonly repo: HardcoverLibraryRepository) {}

  async series(libraryId: number, page: number, size: number, q: string | undefined, gapsOnly: boolean): Promise<HardcoverSeriesPage> {
    const { shelves, total } = await this.repo.seriesPage(libraryId, page, size, q, gapsOnly);
    const rows = await this.repo.seriesBooks(
      libraryId,
      shelves.map((s) => s.id),
    );
    return {
      page,
      size,
      total,
      items: shelves.map((shelf) => {
        const own = rows.filter((r) => r.shelfId === shelf.id);
        return {
          shelfId: shelf.id,
          name: shelf.name,
          collectionId: shelf.collectionId,
          owned: own.filter(hasFile).length,
          read: own.filter((r) => r.hcStatus === HC_STATUS.READ).length,
          books: own.map((r) => ({
            hardcoverBookId: r.hardcoverBookId,
            bookId: r.bookId,
            title: r.title ?? `Hardcover book ${r.hardcoverBookId}`,
            position: r.position,
            hasFile: hasFile(r),
            hardcoverStatus: r.hcStatus,
          })),
        };
      }),
    };
  }

  async nextToRead(libraryId: number): Promise<HardcoverNextBook[]> {
    const seriesRows = await this.repo.seriesBooks(libraryId, await this.repo.seriesShelfIds(libraryId));
    const reading = await this.repo.booksWithStatus(libraryId, [HC_STATUS.READING], NEXT_LIMIT);
    const wanted = await this.repo.booksWithStatus(libraryId, [HC_STATUS.WANT_TO_READ], NEXT_LIMIT);
    return pickNext(seriesRows, [...reading, ...wanted]);
  }
}
