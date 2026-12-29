import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import type { AutoMatchedFile } from '@bookorbit/types';

import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import { bucketAutoMatches, bucketAutoMatchLibraries, bucketFileBooks, bucketFiles, type BucketAutoMatchLibrary } from '../../db/cloud-schema';
import * as schema from '../../db/schema';
import { bookMetadata, books, libraries } from '../../db/schema';
import type { BookScope } from './book-sources.repository';

const KEY_BATCH = 500;

export interface AutoMatchRow extends Pick<AutoMatchedFile, 'bookId' | 'title' | 'error'> {
  key: string;
  at: Date;
}

export const pairOf = (key: string, bookId: number) => `${bookId} ${key}`;

@Injectable()
export class AutoMatchRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async libraries(): Promise<BucketAutoMatchLibrary[]> {
    const rows = await this.db
      .select({ row: bucketAutoMatchLibraries })
      .from(bucketAutoMatchLibraries)
      .innerJoin(libraries, eq(libraries.id, bucketAutoMatchLibraries.libraryId))
      .orderBy(bucketAutoMatchLibraries.libraryId);
    return rows.map(({ row }) => row);
  }

  async library(libraryId: number): Promise<BucketAutoMatchLibrary | null> {
    const [row] = await this.db.select().from(bucketAutoMatchLibraries).where(eq(bucketAutoMatchLibraries.libraryId, libraryId)).limit(1);
    return row ?? null;
  }

  async turnOn(libraryId: number, userId: number): Promise<void> {
    await this.db
      .insert(bucketAutoMatchLibraries)
      .values({ libraryId, userId })
      .onConflictDoUpdate({ target: bucketAutoMatchLibraries.libraryId, set: { userId } });
  }

  async turnOff(libraryId: number): Promise<void> {
    await this.db.delete(bucketAutoMatchLibraries).where(eq(bucketAutoMatchLibraries.libraryId, libraryId));
  }

  async finishCheck(libraryId: number, error: string | null): Promise<void> {
    await this.db.update(bucketAutoMatchLibraries).set({ checkedAt: new Date(), error }).where(eq(bucketAutoMatchLibraries.libraryId, libraryId));
  }

  /**
   * Files not to give to a book of this library without a person: hidden ones, and ones a book here
   * already got. That includes the book itself, so a file somebody removed from it does not come back.
   */
  async unavailableKeys(libraryId: number, keys: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    for (let i = 0; i < keys.length; i += KEY_BATCH) {
      const batch = keys.slice(i, i + KEY_BATCH);
      const [used, hidden] = await Promise.all([
        this.db
          .selectDistinct({ key: bucketFileBooks.objectKey })
          .from(bucketFileBooks)
          .innerJoin(books, eq(books.id, bucketFileBooks.bookId))
          .where(and(eq(books.libraryId, libraryId), inArray(bucketFileBooks.objectKey, batch))),
        this.db
          .select({ key: bucketFiles.objectKey })
          .from(bucketFiles)
          .where(and(eq(bucketFiles.hidden, true), inArray(bucketFiles.objectKey, batch))),
      ]);
      for (const { key } of [...used, ...hidden]) found.add(key);
    }
    return found;
  }

  /** The file and book pairs, as `pairOf`, that were tried this often without success. */
  async givenUp(libraryId: number, attempts: number): Promise<Set<string>> {
    const rows = await this.db
      .select({ key: bucketAutoMatches.objectKey, bookId: bucketAutoMatches.bookId })
      .from(bucketAutoMatches)
      .where(and(eq(bucketAutoMatches.libraryId, libraryId), gte(bucketAutoMatches.attempts, attempts)));
    return new Set(rows.map(({ key, bookId }) => pairOf(key, bookId)));
  }

  async beginAttempt(libraryId: number, objectKey: string, bookId: number): Promise<void> {
    await this.db
      .insert(bucketAutoMatches)
      .values({ libraryId, objectKey, bookId, attempts: 1 })
      .onConflictDoUpdate({
        target: [bucketAutoMatches.objectKey, bucketAutoMatches.bookId],
        set: { libraryId, attempts: sql`${bucketAutoMatches.attempts} + 1`, updatedAt: new Date() },
      });
  }

  async endAttempt(objectKey: string, bookId: number, error: string | null): Promise<void> {
    const now = new Date();
    await this.db
      .update(bucketAutoMatches)
      .set({ error, addedAt: error === null ? now : null, updatedAt: now })
      .where(and(eq(bucketAutoMatches.objectKey, objectKey), eq(bucketAutoMatches.bookId, bookId)));
  }

  /** Newest first. An addition is listed while its book has a file, a failure while it has none. */
  recent({ libraryId, contentFilters }: BookScope, limit: number): Promise<AutoMatchRow[]> {
    const hasFile = sql`exists (select 1 from ${schema.bookFiles} where ${schema.bookFiles.bookId} = ${books.id})`;
    return this.db
      .select({
        bookId: books.id,
        title: sql<string>`coalesce(${bookMetadata.title}, '')`,
        key: bucketAutoMatches.objectKey,
        at: bucketAutoMatches.updatedAt,
        error: bucketAutoMatches.error,
      })
      .from(bucketAutoMatches)
      .innerJoin(books, eq(books.id, bucketAutoMatches.bookId))
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(
        and(
          eq(bucketAutoMatches.libraryId, libraryId),
          eq(books.libraryId, libraryId),
          or(and(isNotNull(bucketAutoMatches.addedAt), hasFile), and(isNotNull(bucketAutoMatches.error), sql`not ${hasFile}`)),
          ...(contentFilters ? buildContentFilterClauses(contentFilters, this.db) : []),
        ),
      )
      .orderBy(desc(bucketAutoMatches.updatedAt), desc(books.id))
      .limit(limit);
  }
}
