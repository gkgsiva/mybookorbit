import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import {
  hardcoverLibraries,
  hardcoverLibraryBooks,
  hardcoverShelfBooks,
  hardcoverShelves,
  type HardcoverLibraryBookRow,
  type HardcoverLibraryRow,
  type HardcoverShelfRow,
  type NewHardcoverLibraryRow,
} from '../../db/cloud-schema';
import * as schema from '../../db/schema';
import { bookFiles, bookMetadata, books, collectionBooks, collections, libraries, libraryFolders } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface ShelfInput {
  kind: 'list' | 'series' | 'status';
  hardcoverId: number;
  name: string;
  position: number;
}

export interface PlaceholderInput {
  hardcoverBookId: number;
  folderPath: string;
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesPosition: string | null;
}

export interface LibraryBookState {
  id: number;
  bookId: number;
  hardcoverBookId: number;
  detailsApplied: boolean;
  detailsHash: string | null;
  status: string;
}

export interface SeriesBookRow {
  shelfId: number;
  position: number;
  hardcoverBookId: number;
  bookId: number | null;
  title: string | null;
  authors: string[] | null;
  seriesName: string | null;
  seriesPosition: string | null;
  hcStatus: number | null;
  status: string | null;
}

export interface ScheduledLibrary {
  libraryId: number;
  userId: number;
  autoSync: boolean;
  autoMatch: boolean;
  lastSyncedAt: Date | null;
  lastAutoMatchAt: Date | null;
}

const PG_UNIQUE_VIOLATION = '23505';
const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  ((err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code) === PG_UNIQUE_VIOLATION;

/** Start of the description of every collection a Hardcover sync creates. */
export const HARDCOVER_COLLECTION_DESCRIPTION_PREFIX = 'From Hardcover (';

@Injectable()
export class HardcoverLibraryRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async insertLibrary(row: NewHardcoverLibraryRow): Promise<HardcoverLibraryRow> {
    const [inserted] = await this.db.insert(hardcoverLibraries).values(row).returning();
    return inserted!;
  }

  async findLibrary(libraryId: number): Promise<(HardcoverLibraryRow & { libraryName: string }) | null> {
    const [row] = await this.db
      .select({ library: hardcoverLibraries, libraryName: libraries.name })
      .from(hardcoverLibraries)
      .innerJoin(libraries, eq(libraries.id, hardcoverLibraries.libraryId))
      .where(eq(hardcoverLibraries.libraryId, libraryId))
      .limit(1);
    return row ? { ...row.library, libraryName: row.libraryName } : null;
  }

  /** Every Hardcover library with automatic work turned on, for the background scheduler. */
  async scheduledLibraries(): Promise<ScheduledLibrary[]> {
    return this.db
      .select({
        libraryId: hardcoverLibraries.libraryId,
        userId: hardcoverLibraries.userId,
        autoSync: hardcoverLibraries.autoSync,
        autoMatch: hardcoverLibraries.autoMatch,
        lastSyncedAt: hardcoverLibraries.lastSyncedAt,
        lastAutoMatchAt: hardcoverLibraries.lastAutoMatchAt,
      })
      .from(hardcoverLibraries)
      .where(sql`${hardcoverLibraries.autoSync} or ${hardcoverLibraries.autoMatch}`)
      .orderBy(asc(hardcoverLibraries.libraryId));
  }

  async libraryIdsForUser(userId: number): Promise<number[]> {
    const rows = await this.db.select({ id: hardcoverLibraries.libraryId }).from(hardcoverLibraries).where(eq(hardcoverLibraries.userId, userId));
    return rows.map((row) => row.id);
  }

  async updateLibrary(libraryId: number, values: Partial<NewHardcoverLibraryRow>): Promise<void> {
    await this.db.update(hardcoverLibraries).set(values).where(eq(hardcoverLibraries.libraryId, libraryId));
  }

  async firstFolder(libraryId: number): Promise<{ id: number; path: string } | null> {
    const [row] = await this.db
      .select({ id: libraryFolders.id, path: libraryFolders.path })
      .from(libraryFolders)
      .where(eq(libraryFolders.libraryId, libraryId))
      .orderBy(asc(libraryFolders.id))
      .limit(1);
    return row ?? null;
  }

  /** Upserts the shelves and drops the ones Hardcover no longer has. Returns every shelf of the library. */
  async saveShelves(libraryId: number, shelves: ShelfInput[]): Promise<HardcoverShelfRow[]> {
    return this.db.transaction(async (tx) => {
      for (const shelf of shelves) {
        await tx
          .insert(hardcoverShelves)
          .values({ libraryId, ...shelf, syncedAt: new Date() })
          .onConflictDoUpdate({
            target: [hardcoverShelves.libraryId, hardcoverShelves.kind, hardcoverShelves.hardcoverId],
            set: { name: shelf.name, position: shelf.position, syncedAt: new Date() },
          });
      }
      const keep = new Set(shelves.map((s) => `${s.kind}:${s.hardcoverId}`));
      const all = await tx.select().from(hardcoverShelves).where(eq(hardcoverShelves.libraryId, libraryId));
      const gone = all.filter((s) => !keep.has(`${s.kind}:${s.hardcoverId}`));
      if (gone.length > 0) {
        await tx.delete(hardcoverShelves).where(
          inArray(
            hardcoverShelves.id,
            gone.map((s) => s.id),
          ),
        );
        const goneCollections = gone.map((s) => s.collectionId).filter((id): id is number => id !== null);
        if (goneCollections.length > 0) await tx.delete(collections).where(inArray(collections.id, goneCollections));
      }
      return all.filter((s) => keep.has(`${s.kind}:${s.hardcoverId}`));
    });
  }

  /** Positions default to the order given; a series passes each book's place in the series. */
  async replaceShelfBooks(shelfId: number, hardcoverBookIds: number[], positions?: number[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(hardcoverShelfBooks).where(eq(hardcoverShelfBooks.shelfId, shelfId));
      for (let i = 0; i < hardcoverBookIds.length; i += 1000) {
        const slice = hardcoverBookIds.slice(i, i + 1000);
        await tx
          .insert(hardcoverShelfBooks)
          .values(slice.map((hardcoverBookId, j) => ({ shelfId, hardcoverBookId, position: positions?.[i + j] ?? i + j })));
      }
    });
  }

  async bookStates(libraryId: number): Promise<LibraryBookState[]> {
    return this.db
      .select({
        id: hardcoverLibraryBooks.id,
        bookId: hardcoverLibraryBooks.bookId,
        hardcoverBookId: hardcoverLibraryBooks.hardcoverBookId,
        detailsApplied: hardcoverLibraryBooks.detailsApplied,
        detailsHash: hardcoverLibraryBooks.detailsHash,
        status: books.status,
      })
      .from(hardcoverLibraryBooks)
      .innerJoin(books, eq(books.id, hardcoverLibraryBooks.bookId))
      .where(eq(hardcoverLibraryBooks.libraryId, libraryId));
  }

  /** A book with no file, its empty metadata row and its Hardcover row, in one commit. */
  async createPlaceholder(libraryId: number, libraryFolderId: number, input: PlaceholderInput): Promise<{ id: number; bookId: number }> {
    return this.db.transaction(async (tx) => {
      const [book] = await tx
        .insert(books)
        .values({ libraryId, libraryFolderId, folderPath: input.folderPath, status: 'missing' })
        .onConflictDoUpdate({ target: [books.libraryId, books.folderPath], set: { updatedAt: new Date() } })
        .returning({ id: books.id });
      await tx.insert(bookMetadata).values({ bookId: book!.id, title: input.title }).onConflictDoNothing();
      const [inserted] = await tx
        .insert(hardcoverLibraryBooks)
        .values({
          libraryId,
          hardcoverBookId: input.hardcoverBookId,
          bookId: book!.id,
          title: input.title,
          authors: input.authors,
          seriesName: input.seriesName,
          seriesPosition: input.seriesPosition,
        })
        .onConflictDoUpdate({
          target: [hardcoverLibraryBooks.libraryId, hardcoverLibraryBooks.hardcoverBookId],
          set: { title: input.title, authors: input.authors, seriesName: input.seriesName, seriesPosition: input.seriesPosition },
        })
        .returning({ id: hardcoverLibraryBooks.id, bookId: hardcoverLibraryBooks.bookId });
      return inserted!;
    });
  }

  async markDetailsApplied(id: number, detailsHash: string): Promise<void> {
    await this.db.update(hardcoverLibraryBooks).set({ detailsApplied: true, detailsHash }).where(eq(hardcoverLibraryBooks.id, id));
  }

  /** Records the account's Hardcover reading status of each book of the library; books without one get none. */
  async setStatuses(libraryId: number, statuses: Map<number, number>): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.update(hardcoverLibraryBooks).set({ hcStatus: null }).where(eq(hardcoverLibraryBooks.libraryId, libraryId));
      const entries = [...statuses];
      for (let i = 0; i < entries.length; i += 1000) {
        const values = sql.join(
          entries.slice(i, i + 1000).map(([bookId, status]) => sql`(${bookId}::int, ${status}::int)`),
          sql`, `,
        );
        await tx.execute(
          sql`update ${hardcoverLibraryBooks} set hc_status = v.status from (values ${values}) as v(hc_id, status) where ${hardcoverLibraryBooks.libraryId} = ${libraryId} and ${hardcoverLibraryBooks.hardcoverBookId} = v.hc_id`,
        );
      }
    });
  }

  /** Books with no file whose Hardcover book is on none of the library's shelves anymore. */
  async staleUnmatchedBookIds(libraryId: number, keepHardcoverIds: number[]): Promise<number[]> {
    const rows = await this.db
      .select({ bookId: hardcoverLibraryBooks.bookId })
      .from(hardcoverLibraryBooks)
      .innerJoin(books, eq(books.id, hardcoverLibraryBooks.bookId))
      .where(
        and(
          eq(hardcoverLibraryBooks.libraryId, libraryId),
          eq(books.status, 'missing'),
          isNull(books.primaryFileId),
          keepHardcoverIds.length > 0 ? notInArray(hardcoverLibraryBooks.hardcoverBookId, keepHardcoverIds) : undefined,
        ),
      );
    return rows.map((row) => row.bookId);
  }

  async setShelfCollection(shelfId: number, collectionId: number): Promise<void> {
    await this.db.update(hardcoverShelves).set({ collectionId }).where(eq(hardcoverShelves.id, shelfId));
  }

  async collectionExists(collectionId: number): Promise<boolean> {
    const [row] = await this.db.select({ id: collections.id }).from(collections).where(eq(collections.id, collectionId)).limit(1);
    return Boolean(row);
  }

  /**
   * Collections a Hardcover sync made for a list, shelf or series of a library that was since
   * deleted: no shelf points at them any more and they hold no book. Returns how many went.
   */
  async deleteLeftoverHardcoverCollections(): Promise<number> {
    const rows = await this.db
      .delete(collections)
      .where(
        and(
          sql`starts_with(${collections.description}, ${HARDCOVER_COLLECTION_DESCRIPTION_PREFIX})`,
          sql`not exists (select 1 from ${hardcoverShelves} where ${hardcoverShelves.collectionId} = ${collections.id})`,
          sql`not exists (select 1 from ${collectionBooks} where ${collectionBooks.collectionId} = ${collections.id})`,
        ),
      )
      .returning({ id: collections.id });
    return rows.length;
  }

  /** Creates a collection under the first free name of the given ones. */
  async createCollection(userId: number, names: string[], icon: string, description: string): Promise<number> {
    for (const name of names) {
      try {
        const [row] = await this.db.insert(collections).values({ userId, name, icon, description }).returning({ id: collections.id });
        return row!.id;
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
      }
    }
    throw new Error('No free collection name');
  }

  /** Makes the collection hold exactly these books, in this order. */
  async replaceCollectionBooks(collectionId: number, bookIds: number[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(collectionBooks).where(eq(collectionBooks.collectionId, collectionId));
      for (let i = 0; i < bookIds.length; i += 1000) {
        await tx.insert(collectionBooks).values(bookIds.slice(i, i + 1000).map((bookId) => ({ collectionId, bookId })));
      }
      await tx.update(collections).set({ updatedAt: new Date() }).where(eq(collections.id, collectionId));
    });
  }

  async counts(libraryId: number): Promise<{ bookCount: number; matchedCount: number; listCount: number; seriesCount: number }> {
    const [bookRow] = await this.db
      .select({
        bookCount: sql<number>`count(*)::int`,
        matchedCount: sql<number>`count(*) filter (where ${books.status} <> 'missing')::int`,
      })
      .from(hardcoverLibraryBooks)
      .innerJoin(books, eq(books.id, hardcoverLibraryBooks.bookId))
      .where(eq(hardcoverLibraryBooks.libraryId, libraryId));
    const [shelfRow] = await this.db
      .select({
        listCount: sql<number>`count(*) filter (where ${hardcoverShelves.kind} <> 'series')::int`,
        seriesCount: sql<number>`count(*) filter (where ${hardcoverShelves.kind} = 'series')::int`,
      })
      .from(hardcoverShelves)
      .where(eq(hardcoverShelves.libraryId, libraryId));
    return {
      bookCount: bookRow?.bookCount ?? 0,
      matchedCount: bookRow?.matchedCount ?? 0,
      listCount: shelfRow?.listCount ?? 0,
      seriesCount: shelfRow?.seriesCount ?? 0,
    };
  }

  /** Books still without a file, a page at a time, optionally filtered by title, author or series. */
  async unmatchedPage(libraryId: number, page: number, size: number, q?: string): Promise<{ rows: HardcoverLibraryBookRow[]; total: number }> {
    return this.bookPage(libraryId, true, page, size, q);
  }

  /** Books that have a file, a page at a time, filtered like unmatchedPage. */
  async matchedPage(libraryId: number, page: number, size: number, q?: string): Promise<{ rows: HardcoverLibraryBookRow[]; total: number }> {
    return this.bookPage(libraryId, false, page, size, q);
  }

  private async bookPage(
    libraryId: number,
    missing: boolean,
    page: number,
    size: number,
    q?: string,
  ): Promise<{ rows: HardcoverLibraryBookRow[]; total: number }> {
    const search = q?.trim() ? `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const where = and(
      eq(hardcoverLibraryBooks.libraryId, libraryId),
      missing ? eq(books.status, 'missing') : ne(books.status, 'missing'),
      search
        ? sql`(${hardcoverLibraryBooks.title} ilike ${search} or ${hardcoverLibraryBooks.authors}::text ilike ${search} or coalesce(${hardcoverLibraryBooks.seriesName}, '') ilike ${search} or coalesce(${hardcoverLibraryBooks.matchedObjectKey}, '') ilike ${search})`
        : undefined,
    );
    const [countRow] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(hardcoverLibraryBooks)
      .innerJoin(books, eq(books.id, hardcoverLibraryBooks.bookId))
      .where(where);
    const rows = await this.db
      .select({ row: hardcoverLibraryBooks })
      .from(hardcoverLibraryBooks)
      .innerJoin(books, eq(books.id, hardcoverLibraryBooks.bookId))
      .where(where)
      .orderBy(
        asc(hardcoverLibraryBooks.seriesName),
        asc(sql`nullif(${hardcoverLibraryBooks.seriesPosition}, '')::numeric`),
        asc(hardcoverLibraryBooks.title),
      )
      .limit(size)
      .offset((page - 1) * size);
    return { rows: rows.map((r) => r.row), total: countRow?.total ?? 0 };
  }

  /** Every book still without a file, in id order, for auto-matching. */
  async unmatchedAfter(libraryId: number, afterId: number, limit: number): Promise<HardcoverLibraryBookRow[]> {
    const rows = await this.db
      .select({ row: hardcoverLibraryBooks })
      .from(hardcoverLibraryBooks)
      .innerJoin(books, eq(books.id, hardcoverLibraryBooks.bookId))
      .where(and(eq(hardcoverLibraryBooks.libraryId, libraryId), eq(books.status, 'missing'), sql`${hardcoverLibraryBooks.id} > ${afterId}`))
      .orderBy(asc(hardcoverLibraryBooks.id))
      .limit(limit);
    return rows.map((r) => r.row);
  }

  /** A book left with no file, so upstream's delete of missing books takes it. */
  async markMissingIfEmpty(bookId: number): Promise<boolean> {
    const rows = await this.db
      .update(books)
      .set({ status: 'missing', primaryFileId: null, updatedAt: new Date() })
      .where(and(eq(books.id, bookId), sql`not exists (select 1 from ${bookFiles} where ${bookFiles.bookId} = ${books.id})`))
      .returning({ id: books.id });
    return rows.length > 0;
  }

  /** Which of these BookOrbit books are Hardcover books of some Hardcover library. */
  async hardcoverBookIds(bookIds: number[]): Promise<Set<number>> {
    if (bookIds.length === 0) return new Set();
    const rows = await this.db
      .select({ bookId: hardcoverLibraryBooks.bookId })
      .from(hardcoverLibraryBooks)
      .where(inArray(hardcoverLibraryBooks.bookId, [...new Set(bookIds)]));
    return new Set(rows.map((r) => r.bookId));
  }

  async findBook(bookId: number): Promise<(HardcoverLibraryBookRow & { status: string }) | null> {
    const [row] = await this.db
      .select({ row: hardcoverLibraryBooks, status: books.status })
      .from(hardcoverLibraryBooks)
      .innerJoin(books, eq(books.id, hardcoverLibraryBooks.bookId))
      .where(eq(hardcoverLibraryBooks.bookId, bookId))
      .limit(1);
    return row ? { ...row.row, status: row.status } : null;
  }

  async recordMatch(bookId: number, result: { objectKey: string } | { error: string }): Promise<void> {
    await this.db
      .update(hardcoverLibraryBooks)
      .set(
        'objectKey' in result
          ? { matchedObjectKey: result.objectKey, matchedAt: new Date(), matchError: null }
          : { matchError: result.error.slice(0, 1000) },
      )
      .where(eq(hardcoverLibraryBooks.bookId, bookId));
  }

  /** Forgets the match of a book whose files were taken off, so it waits for a file again. */
  async clearMatch(bookId: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(hardcoverLibraryBooks)
        .set({ matchedObjectKey: null, matchedAt: null, matchError: null })
        .where(eq(hardcoverLibraryBooks.bookId, bookId));
      await tx.update(books).set({ status: 'missing', primaryFileId: null, updatedAt: new Date() }).where(eq(books.id, bookId));
    });
  }

  /** A file downloaded for the book (from IRC) is BookOrbit's own, not a bucket file. */
  async recordDownload(bookId: number): Promise<void> {
    await this.db
      .update(hardcoverLibraryBooks)
      .set({ matchedObjectKey: null, matchedAt: new Date(), matchError: null })
      .where(eq(hardcoverLibraryBooks.bookId, bookId));
  }

  async recordUnmatch(bookId: number): Promise<void> {
    await this.db
      .update(hardcoverLibraryBooks)
      .set({ matchedObjectKey: null, matchedAt: null, matchError: null })
      .where(eq(hardcoverLibraryBooks.bookId, bookId));
  }

  async ownedCollection(collectionId: number, userId: number): Promise<{ id: number; name: string } | null> {
    const [row] = await this.db
      .select({ id: collections.id, name: collections.name })
      .from(collections)
      .where(and(eq(collections.id, collectionId), eq(collections.userId, userId)))
      .limit(1);
    return row ?? null;
  }

  /** Adds books to the end of a collection, skipping ones it already holds. */
  async addCollectionBooks(collectionId: number, bookIds: number[]): Promise<void> {
    if (bookIds.length === 0) return;
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < bookIds.length; i += 1000) {
        await tx
          .insert(collectionBooks)
          .values(bookIds.slice(i, i + 1000).map((bookId) => ({ collectionId, bookId })))
          .onConflictDoNothing();
      }
      await tx.update(collections).set({ updatedAt: new Date() }).where(eq(collections.id, collectionId));
    });
  }

  /** Series of the library a page at a time, by name, optionally only those with a book still missing. */
  async seriesPage(
    libraryId: number,
    page: number,
    size: number,
    q: string | undefined,
    gapsOnly: boolean,
  ): Promise<{ shelves: HardcoverShelfRow[]; total: number }> {
    const search = q?.trim() ? `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const where = and(
      eq(hardcoverShelves.libraryId, libraryId),
      eq(hardcoverShelves.kind, 'series'),
      search ? sql`${hardcoverShelves.name} ilike ${search}` : undefined,
      gapsOnly
        ? sql`exists (
            select 1 from ${hardcoverShelfBooks}
            left join ${hardcoverLibraryBooks} on ${hardcoverLibraryBooks.libraryId} = ${libraryId}
              and ${hardcoverLibraryBooks.hardcoverBookId} = ${hardcoverShelfBooks.hardcoverBookId}
            left join ${books} on ${books.id} = ${hardcoverLibraryBooks.bookId}
            where ${hardcoverShelfBooks.shelfId} = ${hardcoverShelves.id} and (${books.id} is null or ${books.status} = 'missing'))`
        : undefined,
    );
    const [countRow] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(hardcoverShelves)
      .where(where);
    const shelves = await this.db
      .select()
      .from(hardcoverShelves)
      .where(where)
      .orderBy(asc(hardcoverShelves.name), asc(hardcoverShelves.id))
      .limit(size)
      .offset((page - 1) * size);
    return { shelves, total: countRow?.total ?? 0 };
  }

  /** The books of the given series shelves, in series order, with whether each has a file and its Hardcover status. */
  async seriesBooks(libraryId: number, shelfIds: number[]): Promise<SeriesBookRow[]> {
    if (shelfIds.length === 0) return [];
    return this.db
      .select({
        shelfId: hardcoverShelfBooks.shelfId,
        position: hardcoverShelfBooks.position,
        hardcoverBookId: hardcoverShelfBooks.hardcoverBookId,
        bookId: hardcoverLibraryBooks.bookId,
        title: hardcoverLibraryBooks.title,
        authors: hardcoverLibraryBooks.authors,
        seriesName: hardcoverLibraryBooks.seriesName,
        seriesPosition: hardcoverLibraryBooks.seriesPosition,
        hcStatus: hardcoverLibraryBooks.hcStatus,
        status: books.status,
      })
      .from(hardcoverShelfBooks)
      .leftJoin(
        hardcoverLibraryBooks,
        and(eq(hardcoverLibraryBooks.libraryId, libraryId), eq(hardcoverLibraryBooks.hardcoverBookId, hardcoverShelfBooks.hardcoverBookId)),
      )
      .leftJoin(books, eq(books.id, hardcoverLibraryBooks.bookId))
      .where(inArray(hardcoverShelfBooks.shelfId, shelfIds))
      .orderBy(asc(hardcoverShelfBooks.shelfId), asc(hardcoverShelfBooks.position));
  }

  async seriesShelfIds(libraryId: number): Promise<number[]> {
    const rows = await this.db
      .select({ id: hardcoverShelves.id })
      .from(hardcoverShelves)
      .where(and(eq(hardcoverShelves.libraryId, libraryId), eq(hardcoverShelves.kind, 'series')))
      .orderBy(asc(hardcoverShelves.name));
    return rows.map((r) => r.id);
  }

  /** Books of the library with one of these Hardcover statuses, most recently added to the library first. */
  async booksWithStatus(libraryId: number, statuses: number[], limit: number): Promise<SeriesBookRow[]> {
    return this.db
      .select({
        shelfId: sql<number>`0`,
        position: sql<number>`0`,
        hardcoverBookId: hardcoverLibraryBooks.hardcoverBookId,
        bookId: hardcoverLibraryBooks.bookId,
        title: hardcoverLibraryBooks.title,
        authors: hardcoverLibraryBooks.authors,
        seriesName: hardcoverLibraryBooks.seriesName,
        seriesPosition: hardcoverLibraryBooks.seriesPosition,
        hcStatus: hardcoverLibraryBooks.hcStatus,
        status: books.status,
      })
      .from(hardcoverLibraryBooks)
      .innerJoin(books, eq(books.id, hardcoverLibraryBooks.bookId))
      .where(and(eq(hardcoverLibraryBooks.libraryId, libraryId), inArray(hardcoverLibraryBooks.hcStatus, statuses)))
      .orderBy(sql`${books.status} = 'missing'`, asc(hardcoverLibraryBooks.title))
      .limit(limit);
  }
}
