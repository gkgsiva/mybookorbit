import { Inject, Injectable } from '@nestjs/common';
import { SQL, and, count, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import { workCountSql } from '../../db/book-work-key';
import * as schema from '../../db/schema';
import {
  authors,
  bookAuthors,
  bookLinks,
  bookMetadata,
  books,
  collectionBooks,
  collectionHierarchy,
  collections,
  bookSeries,
  bookSeriesMemberships,
} from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

class CollectionReorderMismatchError extends Error {}

const collectionFields = {
  id: collections.id,
  userId: collections.userId,
  name: collections.name,
  icon: collections.icon,
  description: collections.description,
  isPublic: collections.isPublic,
  coverAspectRatio: collections.coverAspectRatio,
  syncToKobo: collections.syncToKobo,
  displayOrder: collections.displayOrder,
  createdAt: collections.createdAt,
  updatedAt: collections.updatedAt,
};

const collectionFieldsWithVisibleCounts = {
  ...collectionFields,
  bookCount: sql<number>`count(distinct ${books.id})::int`,
  workCount: workCountSql,
};

const collectionHierarchyFields = {
  libraryId: collectionHierarchy.libraryId,
  type: sql<'custom' | 'author' | 'series'>`coalesce(${collectionHierarchy.type}, 'custom')`,
  authorId: collectionHierarchy.authorId,
  seriesId: collectionHierarchy.seriesId,
  legacyAssignmentRequired: sql<boolean>`coalesce(${collectionHierarchy.legacyAssignmentRequired}, true)`,
  followingEnabled: sql<boolean>`coalesce(${collectionHierarchy.followingEnabled}, false)`,
  autoAddEnabled: sql<boolean>`coalesce(${collectionHierarchy.autoAddEnabled}, false)`,
};

const collectionFieldsWithHierarchyAndCounts = {
  ...collectionFieldsWithVisibleCounts,
  ...collectionHierarchyFields,
};

@Injectable()
export class CollectionRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  findAllVisibleForUser(userId: number, visibleBooksWhere: SQL | undefined) {
    return this.db
      .select(collectionFieldsWithHierarchyAndCounts)
      .from(collections)
      .leftJoin(collectionHierarchy, eq(collectionHierarchy.collectionId, collections.id))
      .leftJoin(collectionBooks, eq(collections.id, collectionBooks.collectionId))
      .leftJoin(books, and(eq(books.id, collectionBooks.bookId), ne(books.status, 'processing'), visibleBooksWhere))
      .leftJoin(bookLinks, eq(bookLinks.bookId, books.id))
      .where(or(eq(collections.userId, userId), eq(collections.isPublic, true)))
      .groupBy(
        collections.id,
        collections.userId,
        collectionHierarchy.libraryId,
        collectionHierarchy.type,
        collectionHierarchy.authorId,
        collectionHierarchy.seriesId,
        collectionHierarchy.legacyAssignmentRequired,
        collectionHierarchy.followingEnabled,
        collectionHierarchy.autoAddEnabled,
      )
      .orderBy(collections.displayOrder, collections.name);
  }

  findAllOwnedForUserWithMembership(userId: number, bookIds: number[], visibleBooksWhere: SQL | undefined) {
    const bookIdList = sql.join(
      bookIds.map((id) => sql`${id}`),
      sql`, `,
    );
    return this.db
      .select({
        ...collectionFieldsWithHierarchyAndCounts,
        memberCount: sql<number>`count(distinct case when ${books.id} in (${bookIdList}) then ${books.id} end)::int`,
      })
      .from(collections)
      .leftJoin(collectionHierarchy, eq(collectionHierarchy.collectionId, collections.id))
      .leftJoin(collectionBooks, eq(collections.id, collectionBooks.collectionId))
      .leftJoin(books, and(eq(books.id, collectionBooks.bookId), ne(books.status, 'processing'), visibleBooksWhere))
      .leftJoin(bookLinks, eq(bookLinks.bookId, books.id))
      .where(eq(collections.userId, userId))
      .groupBy(
        collections.id,
        collections.userId,
        collectionHierarchy.libraryId,
        collectionHierarchy.type,
        collectionHierarchy.authorId,
        collectionHierarchy.seriesId,
        collectionHierarchy.legacyAssignmentRequired,
        collectionHierarchy.followingEnabled,
        collectionHierarchy.autoAddEnabled,
      )
      .orderBy(collections.displayOrder, collections.name);
  }

  findById(id: number) {
    return this.db
      .select({ ...collectionFields, ...collectionHierarchyFields })
      .from(collections)
      .leftJoin(collectionHierarchy, eq(collectionHierarchy.collectionId, collections.id))
      .where(eq(collections.id, id))
      .limit(1);
  }

  findByIdForViewer(id: number, userId: number, isSuperuser: boolean, visibleBooksWhere: SQL | undefined) {
    return this.db
      .select(collectionFieldsWithHierarchyAndCounts)
      .from(collections)
      .leftJoin(collectionHierarchy, eq(collectionHierarchy.collectionId, collections.id))
      .leftJoin(collectionBooks, eq(collections.id, collectionBooks.collectionId))
      .leftJoin(books, and(eq(books.id, collectionBooks.bookId), ne(books.status, 'processing'), visibleBooksWhere))
      .leftJoin(bookLinks, eq(bookLinks.bookId, books.id))
      .where(isSuperuser ? eq(collections.id, id) : and(eq(collections.id, id), or(eq(collections.userId, userId), eq(collections.isPublic, true))))
      .groupBy(
        collections.id,
        collections.userId,
        collectionHierarchy.libraryId,
        collectionHierarchy.type,
        collectionHierarchy.authorId,
        collectionHierarchy.seriesId,
        collectionHierarchy.legacyAssignmentRequired,
        collectionHierarchy.followingEnabled,
        collectionHierarchy.autoAddEnabled,
      )
      .limit(1);
  }

  insert(values: typeof collections.$inferInsert) {
    return this.db.insert(collections).values(values).returning();
  }

  async insertWithHierarchy(values: typeof collections.$inferInsert, hierarchy: Omit<typeof collectionHierarchy.$inferInsert, 'collectionId'>) {
    return this.db.transaction(async (tx) => {
      const [inserted] = await tx.insert(collections).values(values).returning();
      if (!inserted) throw new Error('Failed to create collection');
      await tx.insert(collectionHierarchy).values({ ...hierarchy, collectionId: inserted.id });
      return [inserted];
    });
  }

  findHierarchyByCollectionId(collectionId: number) {
    return this.db.select().from(collectionHierarchy).where(eq(collectionHierarchy.collectionId, collectionId)).limit(1);
  }

  findAuthorById(authorId: number) {
    return this.db.select({ id: authors.id, name: authors.name }).from(authors).where(eq(authors.id, authorId)).limit(1);
  }

  findSeriesById(seriesId: number) {
    return this.db.select({ id: bookSeries.id, name: bookSeries.name }).from(bookSeries).where(eq(bookSeries.id, seriesId)).limit(1);
  }

  findAuthorBookIds(authorId: number, libraryId: number) {
    return this.db
      .selectDistinct({ bookId: books.id })
      .from(bookAuthors)
      .innerJoin(books, eq(books.id, bookAuthors.bookId))
      .where(and(eq(bookAuthors.authorId, authorId), eq(books.libraryId, libraryId), ne(books.status, 'processing')));
  }

  findAuthorBookIdsForBooks(authorId: number, libraryId: number, bookIds: number[]) {
    if (bookIds.length === 0) return Promise.resolve([]);
    return this.db
      .selectDistinct({ bookId: books.id })
      .from(bookAuthors)
      .innerJoin(books, eq(books.id, bookAuthors.bookId))
      .where(and(eq(bookAuthors.authorId, authorId), eq(books.libraryId, libraryId), inArray(books.id, bookIds), ne(books.status, 'processing')));
  }

  findSeriesBookIds(seriesId: number, libraryId: number) {
    return this.db
      .select({ bookId: books.id })
      .from(bookSeriesMemberships)
      .innerJoin(books, eq(books.id, bookSeriesMemberships.bookId))
      .where(and(eq(bookSeriesMemberships.seriesId, seriesId), eq(books.libraryId, libraryId), ne(books.status, 'processing')))
      .orderBy(bookSeriesMemberships.seriesIndex, books.id);
  }

  findSeriesBookIdsForBooks(seriesId: number, libraryId: number, bookIds: number[]) {
    if (bookIds.length === 0) return Promise.resolve([]);
    return this.db
      .select({ bookId: books.id })
      .from(bookSeriesMemberships)
      .innerJoin(books, eq(books.id, bookSeriesMemberships.bookId))
      .where(
        and(eq(bookSeriesMemberships.seriesId, seriesId), eq(books.libraryId, libraryId), inArray(books.id, bookIds), ne(books.status, 'processing')),
      );
  }

  findIncompatibleMembershipBookIds(collectionId: number, libraryId: number) {
    return this.db
      .select({ bookId: collectionBooks.bookId })
      .from(collectionBooks)
      .innerJoin(books, eq(books.id, collectionBooks.bookId))
      .where(and(eq(collectionBooks.collectionId, collectionId), ne(books.libraryId, libraryId)));
  }

  findMembershipLibraryIds(collectionId: number) {
    return this.db
      .selectDistinct({ libraryId: books.libraryId })
      .from(collectionBooks)
      .innerJoin(books, eq(books.id, collectionBooks.bookId))
      .where(eq(collectionBooks.collectionId, collectionId));
  }

  findBookLibraryIds(bookIds: number[]) {
    if (bookIds.length === 0) return Promise.resolve([]);
    return this.db.select({ id: books.id, libraryId: books.libraryId }).from(books).where(inArray(books.id, bookIds));
  }

  async assignLibrary(collectionId: number, libraryId: number, incompatibleBookIds: number[]) {
    return this.db.transaction(async (tx) => {
      if (incompatibleBookIds.length > 0) {
        await tx
          .delete(collectionBooks)
          .where(and(eq(collectionBooks.collectionId, collectionId), inArray(collectionBooks.bookId, incompatibleBookIds)));
      }
      await tx
        .insert(collectionHierarchy)
        .values({
          collectionId,
          libraryId,
          legacyAssignmentRequired: false,
          type: 'custom',
        })
        .onConflictDoUpdate({
          target: collectionHierarchy.collectionId,
          set: {
            libraryId,
            legacyAssignmentRequired: false,
            updatedAt: sql`now()`,
          },
        });
      return this.findIncompatibleMembershipBookIds(collectionId, libraryId);
    });
  }

  update(id: number, userId: number, values: Partial<typeof collections.$inferInsert>) {
    return this.db
      .update(collections)
      .set({ ...values, updatedAt: sql`now()` })
      .where(and(eq(collections.id, id), eq(collections.userId, userId)))
      .returning();
  }

  delete(id: number, userId: number) {
    return this.db
      .delete(collections)
      .where(and(eq(collections.id, id), eq(collections.userId, userId)))
      .returning();
  }

  addBooks(collectionId: number, bookIds: number[]) {
    const values = bookIds.map((bookId) => ({ collectionId, bookId }));
    return this.db.insert(collectionBooks).values(values).onConflictDoNothing().returning();
  }

  removeBooks(collectionId: number, bookIds: number[]) {
    return this.db
      .delete(collectionBooks)
      .where(and(eq(collectionBooks.collectionId, collectionId), inArray(collectionBooks.bookId, bookIds)))
      .returning();
  }

  buildReadableMembershipWhere(collectionId: number, userId: number, isSuperuser: boolean): SQL {
    const membership = this.db
      .select({ one: sql`1` })
      .from(collectionBooks)
      .innerJoin(collections, eq(collections.id, collectionBooks.collectionId))
      .where(
        and(
          eq(collectionBooks.collectionId, collectionId),
          eq(collectionBooks.bookId, books.id),
          ...(isSuperuser ? [] : [or(eq(collections.userId, userId), eq(collections.isPublic, true))!]),
        ),
      )
      .limit(1);
    return sql`exists (${membership})`;
  }

  async findBookIdsPage(collectionId: number, libraryIds: number[], page: number, size: number, extraWhere?: SQL) {
    if (libraryIds.length === 0) {
      return {
        bookIds: [],
        total: 0,
        page,
        size,
      };
    }

    const where = and(eq(collectionBooks.collectionId, collectionId), inArray(books.libraryId, libraryIds), ...(extraWhere ? [extraWhere] : []));
    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({ bookId: collectionBooks.bookId })
        .from(collectionBooks)
        .innerJoin(books, eq(books.id, collectionBooks.bookId))
        .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
        .where(where)
        .orderBy(collectionBooks.position)
        .limit(size)
        .offset(page * size),
      this.db
        .select({ total: count() })
        .from(collectionBooks)
        .innerJoin(books, eq(books.id, collectionBooks.bookId))
        .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
        .where(where),
    ]);

    return {
      bookIds: rows.map((row) => row.bookId),
      total: Number(total),
      page,
      size,
    };
  }

  async findAllBookIds(collectionId: number, libraryIds: number[], extraWhere?: SQL): Promise<number[]> {
    if (libraryIds.length === 0) return [];
    const rows = await this.db
      .select({ bookId: collectionBooks.bookId })
      .from(collectionBooks)
      .innerJoin(books, eq(books.id, collectionBooks.bookId))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(and(eq(collectionBooks.collectionId, collectionId), inArray(books.libraryId, libraryIds), ...(extraWhere ? [extraWhere] : [])))
      .orderBy(collectionBooks.position);
    return rows.map((row) => row.bookId);
  }

  async updateDisplayOrders(userId: number, order: { id: number; displayOrder: number }[]): Promise<number> {
    try {
      return await this.db.transaction(async (tx) => {
        let updatedCount = 0;
        for (const item of order) {
          const updatedRows = await tx
            .update(collections)
            .set({ displayOrder: item.displayOrder, updatedAt: sql`now()` })
            .where(and(eq(collections.id, item.id), eq(collections.userId, userId)))
            .returning({ id: collections.id });
          if (updatedRows.length !== 1) throw new CollectionReorderMismatchError();
          updatedCount += 1;
        }
        return updatedCount;
      });
    } catch (error) {
      if (error instanceof CollectionReorderMismatchError) return 0;
      throw error;
    }
  }
}
