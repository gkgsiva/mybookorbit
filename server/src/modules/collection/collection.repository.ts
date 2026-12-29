import { Inject, Injectable } from '@nestjs/common';
import { SQL, and, asc, count, desc, eq, exists, inArray, isNull, lt, lte, ne, notInArray, or, sql, type SQLWrapper } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { alias } from 'drizzle-orm/pg-core';
import type { Pool } from 'pg';

import { DB } from '../../db';
import { workCountSql } from '../../db/book-work-key';
import { normalizeMetadataTextKey, normalizeMetadataTextKeySql } from '../../common/utils/metadata-text-normalize.utils';
import * as schema from '../../db/schema';
import type { MetadataCandidate } from '@bookorbit/types';
import {
  authors,
  bookAuthors,
  bookFiles,
  bookLinks,
  bookMetadata,
  books,
  collectionBooks,
  collectionHierarchy,
  collections,
  bookSeries,
  bookSeriesMemberships,
  collectionDiscoveries,
  users,
} from '../../db/schema';

type Db = NodePgDatabase<typeof schema> & { $client: Pool };
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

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
  booksWithFiles: sql<number>`count(distinct case when ${books.status} = 'present' and exists (
    select 1 from ${bookFiles} where ${bookFiles.bookId} = ${books.id}
  ) then ${books.id} end)::int`,
  metadataOnlyBooks: sql<number>`count(distinct case when ${books.status} = 'present' and not exists (
    select 1 from ${bookFiles} where ${bookFiles.bookId} = ${books.id}
  ) then ${books.id} end)::int`,
  missingPhysicalFileBooks: sql<number>`count(distinct case when ${books.status} = 'missing' then ${books.id} end)::int`,
};

const collectionHierarchyFields = {
  libraryId: collectionHierarchy.libraryId,
  type: sql<'custom' | 'author' | 'series'>`coalesce(${collectionHierarchy.type}, 'custom')`,
  authorId: collectionHierarchy.authorId,
  seriesId: collectionHierarchy.seriesId,
  legacyAssignmentRequired: sql<boolean>`coalesce(${collectionHierarchy.legacyAssignmentRequired}, true)`,
  followingEnabled: sql<boolean>`coalesce(${collectionHierarchy.followingEnabled}, false)`,
  autoAddEnabled: sql<boolean>`coalesce(${collectionHierarchy.autoAddEnabled}, false)`,
  lastDiscoveryAt: collectionHierarchy.lastDiscoveryAt,
  nextDiscoveryAt: collectionHierarchy.nextDiscoveryAt,
  lastDiscoveryStatus: collectionHierarchy.lastDiscoveryStatus,
};

function collectionFieldsWithHierarchyAndCounts(userId: number) {
  return {
    ...collectionFieldsWithVisibleCounts,
    ...collectionHierarchyFields,
    pendingDiscoveryCount: sql<number>`case when ${collections.userId} = ${userId} then (
      select count(*)::int from ${collectionDiscoveries}
      where ${collectionDiscoveries.collectionId} = ${collections.id}
        and ${collectionDiscoveries.status} in ('pending', 'failed')
    ) else 0 end`,
  };
}

@Injectable()
export class CollectionRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  findAllVisibleForUser(userId: number, visibleBooksWhere: SQL | undefined) {
    return this.db
      .select(collectionFieldsWithHierarchyAndCounts(userId))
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
        collectionHierarchy.lastDiscoveryAt,
        collectionHierarchy.nextDiscoveryAt,
        collectionHierarchy.lastDiscoveryStatus,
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
        ...collectionFieldsWithHierarchyAndCounts(userId),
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
        collectionHierarchy.lastDiscoveryAt,
        collectionHierarchy.nextDiscoveryAt,
        collectionHierarchy.lastDiscoveryStatus,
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
      .select(collectionFieldsWithHierarchyAndCounts(userId))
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
        collectionHierarchy.lastDiscoveryAt,
        collectionHierarchy.nextDiscoveryAt,
        collectionHierarchy.lastDiscoveryStatus,
      )
      .limit(1);
  }

  insert(values: typeof collections.$inferInsert) {
    return this.db.insert(collections).values(values).returning();
  }

  /** With `sourceName`, the author or series of that name is linked, and created first when there is none. */
  async insertWithHierarchy(
    values: typeof collections.$inferInsert,
    hierarchy: Omit<typeof collectionHierarchy.$inferInsert, 'collectionId'>,
    sourceName?: string,
  ) {
    return this.db.transaction(async (tx) => {
      const [inserted] = await tx.insert(collections).values(values).returning();
      if (!inserted) throw new Error('Failed to create collection');
      const source =
        sourceName === undefined
          ? {}
          : hierarchy.type === 'author'
            ? { authorId: await this.findOrCreateAuthorId(sourceName, tx) }
            : { seriesId: await this.findOrCreateSeriesId(sourceName, tx) };
      await tx.insert(collectionHierarchy).values({ ...hierarchy, ...source, collectionId: inserted.id });
      return [inserted];
    });
  }

  private async findOrCreateAuthorId(name: string, tx: Tx): Promise<number> {
    const find = () =>
      tx
        .select({ id: authors.id })
        .from(authors)
        .where(eq(normalizeMetadataTextKeySql(authors.name), normalizeMetadataTextKey(name) ?? name))
        .orderBy(desc(eq(authors.name, name)), asc(authors.id))
        .limit(1);
    const [existing] = await find();
    if (existing) return existing.id;
    const [created] = await tx
      .insert(authors)
      .values({ name, sortName: name })
      .onConflictDoNothing({ target: authors.name })
      .returning({ id: authors.id });
    return (created ?? (await find())[0]!).id;
  }

  private async findOrCreateSeriesId(name: string, tx: Tx): Promise<number> {
    const normalizedName = normalizeMetadataTextKey(name) ?? name;
    const [created] = await tx
      .insert(bookSeries)
      .values({ name, normalizedName })
      .onConflictDoNothing({ target: [bookSeries.normalizedName, bookSeries.kind] })
      .returning({ id: bookSeries.id });
    if (created) return created.id;
    const [existing] = await tx
      .select({ id: bookSeries.id })
      .from(bookSeries)
      .where(and(eq(bookSeries.normalizedName, normalizedName), eq(bookSeries.kind, 'books')))
      .limit(1);
    return existing!.id;
  }

  findHierarchyByCollectionId(collectionId: number) {
    return this.db.select().from(collectionHierarchy).where(eq(collectionHierarchy.collectionId, collectionId)).limit(1);
  }

  findDiscoveryOwner(userId: number) {
    return this.db.select({ id: users.id, isSuperuser: users.isSuperuser, active: users.active }).from(users).where(eq(users.id, userId)).limit(1);
  }

  async findDueFollowingCollections(limit: number) {
    return this.db
      .select({ collectionId: collectionHierarchy.collectionId })
      .from(collectionHierarchy)
      .where(
        and(
          eq(collectionHierarchy.followingEnabled, true),
          or(isNull(collectionHierarchy.nextDiscoveryAt), lte(collectionHierarchy.nextDiscoveryAt, new Date())),
        ),
      )
      .orderBy(asc(collectionHierarchy.nextDiscoveryAt), asc(collectionHierarchy.collectionId))
      .limit(limit);
  }

  async withDiscoveryLock<T>(collectionId: number, work: () => Promise<T>): Promise<{ locked: false } | { locked: true; result: T }> {
    const client = await this.db.$client.connect();
    let lockAcquired: boolean;
    try {
      const { rows } = await client.query<{ locked: boolean }>('select pg_try_advisory_lock(hashtext($1), $2) as locked', [
        'bookorbit.collection_discovery',
        collectionId,
      ]);
      lockAcquired = rows[0]?.locked === true;
    } catch (error) {
      client.release(error instanceof Error ? error : true);
      throw error;
    }

    if (!lockAcquired) {
      client.release();
      return { locked: false };
    }

    let workOutcome: { result: T } | { error: unknown };
    try {
      workOutcome = { result: await work() };
    } catch (error) {
      workOutcome = { error };
    }

    let unlockFailed = false;
    let unlockError: unknown;
    try {
      const { rows } = await client.query<{ unlocked: boolean }>('select pg_advisory_unlock(hashtext($1), $2) as unlocked', [
        'bookorbit.collection_discovery',
        collectionId,
      ]);
      if (rows[0]?.unlocked !== true) {
        unlockFailed = true;
        unlockError = new Error('Collection discovery lock was not held during release');
      }
    } catch (error) {
      unlockFailed = true;
      unlockError = error;
    }
    client.release(unlockFailed ? (unlockError instanceof Error ? unlockError : true) : undefined);

    if ('error' in workOutcome && unlockFailed) {
      throw new AggregateError([workOutcome.error, unlockError], 'Collection discovery work and lock release failed');
    }
    if ('error' in workOutcome) throw workOutcome.error;
    if (unlockFailed) throw unlockError;
    return { locked: true, result: workOutcome.result };
  }

  async updateFollowing(collectionId: number, values: { followingEnabled?: boolean; autoAddEnabled?: boolean; nextDiscoveryAt?: Date | null }) {
    return this.db
      .update(collectionHierarchy)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(collectionHierarchy.collectionId, collectionId))
      .returning();
  }

  async updateDiscoveryCheck(
    collectionId: number,
    values: {
      lastDiscoveryAt?: Date;
      nextDiscoveryAt: Date;
      lastDiscoveryStatus: 'complete' | 'partial' | 'failed';
      lastDiscoveryError: string | null;
    },
  ) {
    return this.db
      .update(collectionHierarchy)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(collectionHierarchy.collectionId, collectionId))
      .returning();
  }

  async upsertDiscovery(input: {
    collectionId: number;
    authorId: number | null;
    seriesId: number | null;
    provider: string;
    providerId: string;
    identityKey: string;
    candidate: MetadataCandidate;
  }) {
    const [existing] = await this.db
      .select()
      .from(collectionDiscoveries)
      .where(
        and(
          eq(collectionDiscoveries.collectionId, input.collectionId),
          or(
            eq(collectionDiscoveries.identityKey, input.identityKey),
            and(eq(collectionDiscoveries.provider, input.provider), eq(collectionDiscoveries.providerId, input.providerId)),
          ),
        ),
      )
      .limit(1);
    if (existing) {
      if (existing.status === 'dismissed' || existing.status === 'added') return { ...existing, isNew: false };
      const [updated] = await this.db
        .update(collectionDiscoveries)
        .set({
          authorId: input.authorId,
          seriesId: input.seriesId,
          provider: input.provider,
          providerId: input.providerId,
          identityKey: input.identityKey,
          candidate: input.candidate,
          status: 'pending',
          error: null,
          updatedAt: sql`now()`,
        })
        .where(eq(collectionDiscoveries.id, existing.id))
        .returning();
      return { ...(updated ?? existing), isNew: false };
    }
    const [inserted] = await this.db
      .insert(collectionDiscoveries)
      .values({ ...input, status: 'pending' })
      .onConflictDoNothing()
      .returning();
    if (inserted) return { ...inserted, isNew: true };
    const [conflict] = await this.db
      .select()
      .from(collectionDiscoveries)
      .where(
        and(
          eq(collectionDiscoveries.collectionId, input.collectionId),
          or(
            eq(collectionDiscoveries.identityKey, input.identityKey),
            and(eq(collectionDiscoveries.provider, input.provider), eq(collectionDiscoveries.providerId, input.providerId)),
          ),
        ),
      )
      .limit(1);
    if (!conflict) throw new Error('Discovery identity conflict could not be resolved');
    return { ...conflict, isNew: false };
  }

  /** Whether an earlier check of this collection has found anything. */
  async hasDiscoveries(collectionId: number): Promise<boolean> {
    const rows = await this.db
      .select({ id: collectionDiscoveries.id })
      .from(collectionDiscoveries)
      .where(eq(collectionDiscoveries.collectionId, collectionId))
      .limit(1);
    return rows.length > 0;
  }

  /** Which of these discoveries another collection of the same user found first, by title and a shared author. */
  async findKnownFromOtherCollections(userId: number, discoveryIds: number[]): Promise<number[]> {
    if (discoveryIds.length === 0) return [];
    const earlier = alias(collectionDiscoveries, 'earlier');
    const titleOf = (candidate: SQLWrapper) => sql`lower(trim(${candidate}->>'title'))`;
    const authorsOf = (candidate: SQLWrapper) => sql`coalesce(${candidate}->'authors', '[]'::jsonb)`;
    const rows = await this.db
      .selectDistinct({ id: collectionDiscoveries.id })
      .from(collectionDiscoveries)
      .innerJoin(collections, and(eq(collections.userId, userId), ne(collections.id, collectionDiscoveries.collectionId)))
      .innerJoin(
        earlier,
        and(
          eq(earlier.collectionId, collections.id),
          lt(earlier.id, collectionDiscoveries.id),
          sql`${titleOf(earlier.candidate)} = ${titleOf(collectionDiscoveries.candidate)}`,
          sql`exists (
            select 1 from jsonb_array_elements_text(${authorsOf(earlier.candidate)}) as known(name)
            join jsonb_array_elements_text(${authorsOf(collectionDiscoveries.candidate)}) as found(name) on lower(known.name) = lower(found.name)
          )`,
        ),
      )
      .where(inArray(collectionDiscoveries.id, discoveryIds));
    return rows.map((row) => row.id);
  }

  async listDiscoveries(collectionId: number, status: string | undefined, limit: number, offset: number) {
    const where = and(eq(collectionDiscoveries.collectionId, collectionId), status ? eq(collectionDiscoveries.status, status) : undefined);
    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select()
        .from(collectionDiscoveries)
        .where(where)
        .orderBy(desc(collectionDiscoveries.discoveredAt), desc(collectionDiscoveries.id))
        .limit(limit)
        .offset(offset),
      this.db.select({ total: count() }).from(collectionDiscoveries).where(where),
    ]);
    return { items: rows, total: Number(total), limit, offset };
  }

  findDiscoveryById(collectionId: number, discoveryId: number) {
    return this.db
      .select()
      .from(collectionDiscoveries)
      .where(and(eq(collectionDiscoveries.collectionId, collectionId), eq(collectionDiscoveries.id, discoveryId)))
      .limit(1);
  }

  withResolutionTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  findDiscoveryForUpdate(collectionId: number, discoveryId: number, tx: Tx) {
    return tx
      .select()
      .from(collectionDiscoveries)
      .where(and(eq(collectionDiscoveries.collectionId, collectionId), eq(collectionDiscoveries.id, discoveryId)))
      .limit(1)
      .for('update');
  }

  lockCollectionIdentity(collectionId: number, tx: Tx) {
    return tx
      .select({
        libraryId: collectionHierarchy.libraryId,
        type: collectionHierarchy.type,
        authorId: collectionHierarchy.authorId,
        seriesId: collectionHierarchy.seriesId,
      })
      .from(collectionHierarchy)
      .where(eq(collectionHierarchy.collectionId, collectionId))
      .limit(1)
      .for('update');
  }

  updateDiscovery(
    discoveryId: number,
    values: {
      status: 'pending' | 'added' | 'dismissed' | 'failed';
      addedBookId?: number | null;
      autoAdded?: boolean;
      error?: string | null;
      resolutionType?: 'existing' | 'separate' | 'new' | null;
      resolutionLibraryId?: number | null;
      resolutionConflictBookIds?: number[] | null;
      resolvedAt?: Date | null;
    },
    tx?: Tx,
  ) {
    return (tx ?? this.db)
      .update(collectionDiscoveries)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(collectionDiscoveries.id, discoveryId))
      .returning();
  }

  async findCollectionSourceAndOwner(collectionId: number) {
    return this.db
      .select({
        collectionId: collections.id,
        userId: collections.userId,
        type: collectionHierarchy.type,
        libraryId: collectionHierarchy.libraryId,
        authorId: collectionHierarchy.authorId,
        seriesId: collectionHierarchy.seriesId,
        followingEnabled: collectionHierarchy.followingEnabled,
        autoAddEnabled: collectionHierarchy.autoAddEnabled,
        authorName: authors.name,
        seriesName: bookSeries.name,
        ownerIsSuperuser: users.isSuperuser,
        ownerActive: users.active,
        lastDiscoveryAt: collectionHierarchy.lastDiscoveryAt,
      })
      .from(collections)
      .innerJoin(collectionHierarchy, eq(collectionHierarchy.collectionId, collections.id))
      .innerJoin(users, eq(users.id, collections.userId))
      .leftJoin(authors, eq(authors.id, collectionHierarchy.authorId))
      .leftJoin(bookSeries, eq(bookSeries.id, collectionHierarchy.seriesId))
      .where(eq(collections.id, collectionId))
      .limit(1);
  }

  findAuthorById(authorId: number) {
    return this.db.select({ id: authors.id, name: authors.name }).from(authors).where(eq(authors.id, authorId)).limit(1);
  }

  findSeriesById(seriesId: number) {
    return this.db.select({ id: bookSeries.id, name: bookSeries.name }).from(bookSeries).where(eq(bookSeries.id, seriesId)).limit(1);
  }

  findAuthorBookIds(authorId: number, libraryId: number, visibleBooksWhere?: SQL) {
    return this.db
      .selectDistinct({ bookId: books.id })
      .from(bookAuthors)
      .innerJoin(books, eq(books.id, bookAuthors.bookId))
      .where(and(eq(bookAuthors.authorId, authorId), eq(books.libraryId, libraryId), ne(books.status, 'processing'), visibleBooksWhere));
  }

  findAuthorBookIdsForBooks(authorId: number, libraryId: number, bookIds: number[], tx?: Tx) {
    if (bookIds.length === 0) return Promise.resolve([]);
    return (tx ?? this.db)
      .selectDistinct({ bookId: books.id })
      .from(bookAuthors)
      .innerJoin(books, eq(books.id, bookAuthors.bookId))
      .where(and(eq(bookAuthors.authorId, authorId), eq(books.libraryId, libraryId), inArray(books.id, bookIds), ne(books.status, 'processing')));
  }

  findSeriesBookIds(seriesId: number, libraryId: number, visibleBooksWhere?: SQL) {
    return this.db
      .select({ bookId: books.id })
      .from(bookSeriesMemberships)
      .innerJoin(books, eq(books.id, bookSeriesMemberships.bookId))
      .where(and(eq(bookSeriesMemberships.seriesId, seriesId), eq(books.libraryId, libraryId), ne(books.status, 'processing'), visibleBooksWhere))
      .orderBy(bookSeriesMemberships.seriesIndex, books.id);
  }

  findSeriesBookIdsForBooks(seriesId: number, libraryId: number, bookIds: number[], tx?: Tx) {
    if (bookIds.length === 0) return Promise.resolve([]);
    return (tx ?? this.db)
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

  findBookLibraryIds(bookIds: number[], visibleBooksWhere?: SQL) {
    if (bookIds.length === 0) return Promise.resolve([]);
    return this.db
      .select({ id: books.id, libraryId: books.libraryId })
      .from(books)
      .where(and(inArray(books.id, bookIds), visibleBooksWhere));
  }

  /** Of the given books, those of the library that can be opened: present, with at least one file. */
  findBooksWithFiles(bookIds: number[], libraryId: number, visibleBooksWhere: SQL | undefined) {
    if (bookIds.length === 0) return Promise.resolve([]);
    const files = this.db.select({ id: bookFiles.id }).from(bookFiles).where(eq(bookFiles.bookId, books.id));
    return this.db
      .select({ id: books.id })
      .from(books)
      .where(and(inArray(books.id, bookIds), eq(books.libraryId, libraryId), eq(books.status, 'present'), exists(files), visibleBooksWhere));
  }

  async countOwnedInLibrary(userId: number, libraryId: number): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(collections)
      .innerJoin(collectionHierarchy, eq(collectionHierarchy.collectionId, collections.id))
      .where(and(eq(collections.userId, userId), eq(collectionHierarchy.libraryId, libraryId)));
    return Number(row?.total ?? 0);
  }

  /** How many books the collection would hold once the given ones are in it. */
  async countBooksWith(collectionId: number, bookIds: number[]): Promise<number> {
    const [row] = await this.db
      .select({ others: count() })
      .from(collectionBooks)
      .where(and(eq(collectionBooks.collectionId, collectionId), notInArray(collectionBooks.bookId, bookIds)));
    return Number(row?.others ?? 0) + bookIds.length;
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

  addBooks(collectionId: number, bookIds: number[], tx?: Tx) {
    const values = bookIds.map((bookId) => ({ collectionId, bookId }));
    return (tx ?? this.db).insert(collectionBooks).values(values).onConflictDoNothing().returning();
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
