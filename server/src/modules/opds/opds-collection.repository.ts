import { Inject, Injectable } from '@nestjs/common';
import { type SQL, and, count, eq, inArray, isNotNull, notExists, notInArray, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ContentFilterRules } from '@bookorbit/types';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { books, collectionBooks, collectionHierarchy, collections } from '../../db/schema';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';

type Db = NodePgDatabase<typeof schema>;

@Injectable()
export class OpdsCollectionRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  findById(id: number) {
    return this.db.select({ userId: collections.userId, isPublic: collections.isPublic }).from(collections).where(eq(collections.id, id)).limit(1);
  }

  // bookClauses narrow which member books a collection's count includes, never which collections list.
  // A null accessibleLibraryIds means every library is visible.
  findVisibleForUser(
    userId: number,
    accessibleLibraryIds: number[] | null,
    isSuperuser: boolean,
    contentFilters?: ContentFilterRules,
    bookClauses: SQL[] = [],
  ) {
    const libraryAccess =
      accessibleLibraryIds === null ? undefined : accessibleLibraryIds.length === 0 ? sql`false` : inArray(books.libraryId, accessibleLibraryIds);
    const filterClauses = !isSuperuser && contentFilters ? buildContentFilterClauses(contentFilters, this.db) : [];

    return this.db
      .select({ id: collections.id, name: collections.name, bookCount: sql<number>`count(${books.id})::int` })
      .from(collections)
      .leftJoin(collectionBooks, eq(collectionBooks.collectionId, collections.id))
      .leftJoin(books, and(eq(books.id, collectionBooks.bookId), eq(books.status, 'present'), libraryAccess, ...filterClauses, ...bookClauses))
      .where(this.visibleForUser(userId, accessibleLibraryIds))
      .groupBy(collections.id)
      .orderBy(collections.name);
  }

  async countVisibleForUser(userId: number, accessibleLibraryIds: number[] | null): Promise<number> {
    const [row] = await this.db.select({ total: count() }).from(collections).where(this.visibleForUser(userId, accessibleLibraryIds));
    return Number(row?.total ?? 0);
  }

  // As in the web app: a shared collection of a library the reader cannot open stays out of sight.
  private visibleForUser(userId: number, accessibleLibraryIds: number[] | null) {
    const own = eq(collections.userId, userId);
    const shared = eq(collections.isPublic, true);
    if (accessibleLibraryIds === null) return or(own, shared)!;
    const inClosedLibrary = this.db
      .select({ one: sql`1` })
      .from(collectionHierarchy)
      .where(
        and(
          eq(collectionHierarchy.collectionId, collections.id),
          isNotNull(collectionHierarchy.libraryId),
          accessibleLibraryIds.length === 0 ? undefined : notInArray(collectionHierarchy.libraryId, accessibleLibraryIds),
        ),
      );
    return or(own, and(shared, notExists(inClosedLibrary)))!;
  }
}
