import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import type { HardcoverSeriesLinkFilter, HardcoverSeriesMode } from '@bookorbit/types';

import { DB } from '../../db';
import { hardcoverLibraryBooks, hardcoverSeriesLinks, type HardcoverSeriesLinkRow } from '../../db/cloud-schema';
import * as schema from '../../db/schema';
import { bookSeries, bookSeriesMemberships, books } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

/** One book of a BookOrbit series in the library, with its Hardcover book when it is one. */
export interface SeriesMemberRow {
  seriesId: number;
  seriesName: string;
  bookId: number;
  seriesIndex: string | null;
  hardcoverBookId: number | null;
}

export interface SeriesLinkUpdate {
  hardcoverSeriesId: number | null;
  hardcoverSeriesName: string | null;
  hardcoverCount: number | null;
  matchedBy: 'book' | 'manual' | null;
}

export interface SeriesLinkListRow extends HardcoverSeriesLinkRow {
  name: string;
  bookCount: number;
  withFile: number;
}

/** Longest series filled without being asked: a longer one fills only when set to Fill by hand. */
export const AUTO_FILL_MAX_BOOKS = 60;

/** Whether a series' missing volumes are being added. */
export const SERIES_FILLING_SQL = sql<boolean>`(${hardcoverSeriesLinks.hardcoverSeriesId} is not null and (${hardcoverSeriesLinks.mode} = 'fill' or (${hardcoverSeriesLinks.mode} = 'auto' and ${hardcoverSeriesLinks.matchedBy} = 'book' and coalesce(${hardcoverSeriesLinks.hardcoverCount}, 0) <= ${AUTO_FILL_MAX_BOOKS})))`;

export function isFilling(link: Pick<HardcoverSeriesLinkRow, 'hardcoverSeriesId' | 'mode' | 'matchedBy' | 'hardcoverCount'>): boolean {
  if (link.hardcoverSeriesId === null) return false;
  if (link.mode === 'fill') return true;
  return link.mode === 'auto' && link.matchedBy === 'book' && (link.hardcoverCount ?? 0) <= AUTO_FILL_MAX_BOOKS;
}

@Injectable()
export class HardcoverSeriesLinksRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Every book series membership of the library's books. Bounded by the library's size; read once per sync. */
  async members(libraryId: number): Promise<SeriesMemberRow[]> {
    return this.db
      .select({
        seriesId: bookSeries.id,
        seriesName: bookSeries.name,
        bookId: books.id,
        seriesIndex: bookSeriesMemberships.seriesIndex,
        hardcoverBookId: hardcoverLibraryBooks.hardcoverBookId,
      })
      .from(books)
      .innerJoin(bookSeriesMemberships, eq(bookSeriesMemberships.bookId, books.id))
      .innerJoin(bookSeries, and(eq(bookSeries.id, bookSeriesMemberships.seriesId), eq(bookSeries.kind, 'books')))
      .leftJoin(hardcoverLibraryBooks, eq(hardcoverLibraryBooks.bookId, books.id))
      .where(eq(books.libraryId, libraryId))
      .orderBy(asc(bookSeries.id));
  }

  async links(libraryId: number): Promise<HardcoverSeriesLinkRow[]> {
    return this.db.select().from(hardcoverSeriesLinks).where(eq(hardcoverSeriesLinks.libraryId, libraryId));
  }

  async findLink(libraryId: number, seriesId: number): Promise<HardcoverSeriesLinkRow | null> {
    const [row] = await this.db
      .select()
      .from(hardcoverSeriesLinks)
      .where(and(eq(hardcoverSeriesLinks.libraryId, libraryId), eq(hardcoverSeriesLinks.seriesId, seriesId)))
      .limit(1);
    return row ?? null;
  }

  async seriesName(seriesId: number): Promise<string | null> {
    const [row] = await this.db.select({ name: bookSeries.name }).from(bookSeries).where(eq(bookSeries.id, seriesId)).limit(1);
    return row?.name ?? null;
  }

  async saveLink(libraryId: number, seriesId: number, update: Partial<SeriesLinkUpdate> & { mode?: HardcoverSeriesMode }): Promise<void> {
    await this.db
      .insert(hardcoverSeriesLinks)
      .values({ libraryId, seriesId, ...update })
      .onConflictDoUpdate({
        target: [hardcoverSeriesLinks.libraryId, hardcoverSeriesLinks.seriesId],
        set: { ...update, updatedAt: new Date() },
      });
  }

  /** A page of the library's series with their links, for the Series tab. */
  async page(
    libraryId: number,
    page: number,
    size: number,
    q: string | undefined,
    filter: HardcoverSeriesLinkFilter,
  ): Promise<{ rows: SeriesLinkListRow[]; total: number }> {
    const bookCount = sql<number>`count(distinct ${books.id})::int`;
    const withFile = sql<number>`count(distinct ${books.id}) filter (where ${books.status} <> 'missing')::int`;
    const conditions = [eq(hardcoverSeriesLinks.libraryId, libraryId)];
    if (q?.trim())
      conditions.push(sql`(${bookSeries.name} ilike ${`%${q.trim()}%`} or ${hardcoverSeriesLinks.hardcoverSeriesName} ilike ${`%${q.trim()}%`})`);
    if (filter === 'filling') conditions.push(SERIES_FILLING_SQL);
    if (filter === 'unlinked') conditions.push(sql`${hardcoverSeriesLinks.hardcoverSeriesId} is null`);
    if (filter === 'ignored') conditions.push(eq(hardcoverSeriesLinks.mode, 'ignore'));
    const having =
      filter === 'gaps'
        ? sql`${hardcoverSeriesLinks.mode} <> 'ignore' and (${withFile} < coalesce(${hardcoverSeriesLinks.hardcoverCount}, 0) or ${bookCount} < coalesce(${hardcoverSeriesLinks.hardcoverCount}, 0))`
        : sql`true`;
    const base = this.db
      .select({ link: hardcoverSeriesLinks, name: bookSeries.name, bookCount, withFile })
      .from(hardcoverSeriesLinks)
      .innerJoin(bookSeries, eq(bookSeries.id, hardcoverSeriesLinks.seriesId))
      .innerJoin(bookSeriesMemberships, eq(bookSeriesMemberships.seriesId, bookSeries.id))
      .innerJoin(books, and(eq(books.id, bookSeriesMemberships.bookId), eq(books.libraryId, libraryId)))
      .where(and(...conditions))
      .groupBy(hardcoverSeriesLinks.id, bookSeries.name)
      .having(having)
      .$dynamic();
    const [rows, [count]] = await Promise.all([
      base
        .orderBy(asc(bookSeries.name))
        .limit(size)
        .offset((page - 1) * size),
      this.db.select({ total: sql<number>`count(*)::int` }).from(base.as('series_page')),
    ]);
    return { rows: rows.map((r) => ({ ...r.link, name: r.name, bookCount: r.bookCount, withFile: r.withFile })), total: count?.total ?? 0 };
  }
}
