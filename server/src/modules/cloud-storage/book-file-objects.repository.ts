import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import { bookFileObjects, type BookFileObject, type NewBookFileObject } from '../../db/cloud-schema';
import * as schema from '../../db/schema';
import { bookFiles, bookMetadata, books, libraries } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface CloudBookFileRow {
  id: number;
  bookId: number;
  publicId: string;
  absolutePath: string;
  format: string | null;
  role: string;
}

const fileColumns = {
  id: bookFiles.id,
  bookId: bookFiles.bookId,
  publicId: bookFiles.publicId,
  absolutePath: bookFiles.absolutePath,
  format: bookFiles.format,
  role: bookFiles.role,
};

@Injectable()
export class BookFileObjectsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findObject(bookFileId: number): Promise<BookFileObject | null> {
    const [row] = await this.db.select().from(bookFileObjects).where(eq(bookFileObjects.bookFileId, bookFileId)).limit(1);
    return row ?? null;
  }

  async findFile(bookFileId: number): Promise<CloudBookFileRow | null> {
    const [row] = await this.db.select(fileColumns).from(bookFiles).where(eq(bookFiles.id, bookFileId)).limit(1);
    return row ?? null;
  }

  async findFilesForBook(bookId: number): Promise<CloudBookFileRow[]> {
    return this.db.select(fileColumns).from(bookFiles).where(eq(bookFiles.bookId, bookId)).orderBy(asc(bookFiles.id));
  }

  async findFilesByPaths(paths: string[]): Promise<(CloudBookFileRow & { object: BookFileObject | null })[]> {
    if (paths.length === 0) return [];
    const rows = await this.db
      .select({ file: fileColumns, object: bookFileObjects })
      .from(bookFiles)
      .leftJoin(bookFileObjects, eq(bookFileObjects.bookFileId, bookFiles.id))
      .where(inArray(bookFiles.absolutePath, paths));
    return rows.map((row) => ({ ...row.file, object: row.object }));
  }

  async upsertObject(row: NewBookFileObject): Promise<void> {
    await this.forgetOrphanKey(row.objectKey);
    await this.db
      .insert(bookFileObjects)
      .values(row)
      .onConflictDoUpdate({
        target: bookFileObjects.bookFileId,
        set: {
          objectKey: row.objectKey,
          sizeBytes: row.sizeBytes,
          sourceMtimeMs: row.sourceMtimeMs,
          sha256: row.sha256,
          etag: row.etag,
          contentType: row.contentType,
          uploadedAt: sql`now()`,
        },
      });
  }

  /** The live row for a key; a row whose book file is gone (an orphan) does not count. */
  async findByKey(objectKey: string): Promise<BookFileObject | null> {
    const [row] = await this.db
      .select({ object: bookFileObjects })
      .from(bookFileObjects)
      .innerJoin(bookFiles, eq(bookFiles.id, bookFileObjects.bookFileId))
      .where(eq(bookFileObjects.objectKey, objectKey))
      .limit(1);
    return row?.object ?? null;
  }

  /** Drops the row an orphan holds for this key, so the key can be linked again. The object itself stays. */
  async forgetOrphanKey(objectKey: string): Promise<void> {
    await this.db
      .delete(bookFileObjects)
      .where(
        and(
          eq(bookFileObjects.objectKey, objectKey),
          sql`not exists (select 1 from ${bookFiles} where ${bookFiles.id} = ${bookFileObjects.bookFileId})`,
        ),
      );
  }

  async libraryOfBook(bookId: number): Promise<number | null> {
    const [row] = await this.db.select({ libraryId: books.libraryId }).from(books).where(eq(books.id, bookId)).limit(1);
    return row?.libraryId ?? null;
  }

  /** The book and library a file belongs to, for messages. */
  async describeFileOwner(bookFileId: number): Promise<{ bookId: number; title: string; libraryId: number; libraryName: string } | null> {
    const [row] = await this.db
      .select({ bookId: books.id, title: bookMetadata.title, libraryId: libraries.id, libraryName: libraries.name })
      .from(bookFiles)
      .innerJoin(books, eq(books.id, bookFiles.bookId))
      .innerJoin(libraries, eq(libraries.id, books.libraryId))
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(eq(bookFiles.id, bookFileId))
      .limit(1);
    return row ? { ...row, title: row.title ?? `#${row.bookId}` } : null;
  }

  async findBySha256(sha256: string, sizeBytes: number): Promise<BookFileObject | null> {
    const [row] = await this.db
      .select({ object: bookFileObjects })
      .from(bookFileObjects)
      .innerJoin(bookFiles, eq(bookFiles.id, bookFileObjects.bookFileId))
      .where(and(eq(bookFileObjects.sha256, sha256), eq(bookFileObjects.sizeBytes, sizeBytes)))
      .limit(1);
    return row?.object ?? null;
  }

  /** Keys under a bucket prefix that some book file already uses. */
  async linkedKeysUnder(prefix: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ key: bookFileObjects.objectKey })
      .from(bookFileObjects)
      .innerJoin(bookFiles, eq(bookFiles.id, bookFileObjects.bookFileId))
      .where(sql`starts_with(${bookFileObjects.objectKey}, ${prefix})`);
    return new Set(rows.map((row) => row.key));
  }

  async bookIdsForKeys(keys: string[]): Promise<Map<string, number>> {
    if (keys.length === 0) return new Map();
    const rows = await this.db
      .select({ key: bookFileObjects.objectKey, bookId: bookFiles.bookId })
      .from(bookFileObjects)
      .innerJoin(bookFiles, eq(bookFiles.id, bookFileObjects.bookFileId))
      .where(inArray(bookFileObjects.objectKey, keys));
    return new Map(rows.map((row) => [row.key, row.bookId]));
  }

  /** Objects whose book file row is gone, oldest id first, a page at a time. */
  async findOrphans(afterBookFileId: number, limit: number): Promise<BookFileObject[]> {
    return this.db
      .select({ object: bookFileObjects })
      .from(bookFileObjects)
      .leftJoin(bookFiles, eq(bookFiles.id, bookFileObjects.bookFileId))
      .where(and(isNull(bookFiles.id), gt(bookFileObjects.bookFileId, afterBookFileId)))
      .orderBy(asc(bookFileObjects.bookFileId))
      .limit(limit)
      .then((rows) => rows.map((row) => row.object));
  }

  async deleteObjects(bookFileIds: number[]): Promise<void> {
    if (bookFileIds.length === 0) return;
    await this.db.delete(bookFileObjects).where(inArray(bookFileObjects.bookFileId, bookFileIds));
  }

  async countFilesWithoutObject(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(bookFiles)
      .innerJoin(books, eq(books.id, bookFiles.bookId))
      .leftJoin(bookFileObjects, eq(bookFileObjects.bookFileId, bookFiles.id))
      .where(and(isNull(bookFileObjects.bookFileId), ne(books.status, 'processing')));
    return row?.count ?? 0;
  }

  async countObjects(): Promise<{ count: number; bytes: number }> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${bookFileObjects.sizeBytes}), 0)::bigint` })
      .from(bookFileObjects);
    return { count: row?.count ?? 0, bytes: Number(row?.bytes ?? 0) };
  }

  /** Book ids from the given list that no longer exist, for the cover orphan sweep. */
  async missingBookIds(bookIds: number[]): Promise<number[]> {
    if (bookIds.length === 0) return [];
    const existing = await this.db.select({ id: books.id }).from(books).where(inArray(books.id, bookIds));
    const present = new Set(existing.map((row) => row.id));
    return bookIds.filter((id) => !present.has(id));
  }

  async libraryFolderPaths(): Promise<string[]> {
    const rows = await this.db.select({ path: schema.libraryFolders.path }).from(schema.libraryFolders);
    return rows.map((row) => row.path);
  }

  async libraryFolderPathsFor(libraryId: number): Promise<string[]> {
    const rows = await this.db
      .select({ path: schema.libraryFolders.path })
      .from(schema.libraryFolders)
      .where(eq(schema.libraryFolders.libraryId, libraryId));
    return rows.map((row) => row.path);
  }

  async firstActiveSuperuserId(): Promise<number | null> {
    const [row] = await this.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.isSuperuser, true), eq(schema.users.active, true)))
      .orderBy(asc(schema.users.id))
      .limit(1);
    return row?.id ?? null;
  }
}
