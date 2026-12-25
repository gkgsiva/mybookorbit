import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import { bookFileObjects, type BookFileObject, type NewBookFileObject } from '../../db/cloud-schema';
import * as schema from '../../db/schema';
import { bookFiles, books } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface CloudBookFileRow {
  id: number;
  bookId: number;
  publicId: string;
  absolutePath: string;
  format: string | null;
  role: string;
  /** The folder books.folder_path names, or the file itself for a one-file book. */
  bookFolderPath: string | null;
}

const fileColumns = {
  id: bookFiles.id,
  bookId: bookFiles.bookId,
  publicId: bookFiles.publicId,
  absolutePath: bookFiles.absolutePath,
  format: bookFiles.format,
  role: bookFiles.role,
  bookFolderPath: books.folderPath,
};

@Injectable()
export class BookFileObjectsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findObject(bookFileId: number): Promise<BookFileObject | null> {
    const [row] = await this.db.select().from(bookFileObjects).where(eq(bookFileObjects.bookFileId, bookFileId)).limit(1);
    return row ?? null;
  }

  async findFile(bookFileId: number): Promise<CloudBookFileRow | null> {
    const [row] = await this.db
      .select(fileColumns)
      .from(bookFiles)
      .innerJoin(books, eq(books.id, bookFiles.bookId))
      .where(eq(bookFiles.id, bookFileId))
      .limit(1);
    return row ?? null;
  }

  async findFilesForBook(bookId: number): Promise<CloudBookFileRow[]> {
    return this.db
      .select(fileColumns)
      .from(bookFiles)
      .innerJoin(books, eq(books.id, bookFiles.bookId))
      .where(eq(bookFiles.bookId, bookId))
      .orderBy(asc(bookFiles.id));
  }

  async findFilesByPaths(paths: string[]): Promise<(CloudBookFileRow & { object: BookFileObject | null })[]> {
    if (paths.length === 0) return [];
    const rows = await this.db
      .select({ file: fileColumns, object: bookFileObjects })
      .from(bookFiles)
      .innerJoin(books, eq(books.id, bookFiles.bookId))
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

  /** The keys among these that a book file already uses. */
  async linkedKeys(keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const rows = await this.db
      .select({ key: bookFileObjects.objectKey })
      .from(bookFileObjects)
      .innerJoin(bookFiles, eq(bookFiles.id, bookFileObjects.bookFileId))
      .where(inArray(bookFileObjects.objectKey, keys));
    return new Set(rows.map((row) => row.key));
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
