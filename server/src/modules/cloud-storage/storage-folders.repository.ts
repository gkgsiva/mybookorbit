import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lt, notExists, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import { bookFileObjects, bookStorageFolders, libraryStorageFolders, type LibraryStorageFolder } from '../../db/cloud-schema';
import * as schema from '../../db/schema';
import { authors, bookAuthors, bookFiles, bookMetadata, books, libraries, libraryFolders } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export interface BookFolderRow {
  bookId: number;
  libraryId: number;
  folderName: string;
  libraryFolderName: string;
  ready: boolean;
}

export interface BookNaming {
  libraryId: number;
  title: string | null;
  author: string | null;
}

const bookFolderColumns = {
  bookId: bookStorageFolders.bookId,
  libraryId: bookStorageFolders.libraryId,
  folderName: bookStorageFolders.folderName,
  libraryFolderName: libraryStorageFolders.folderName,
  ready: sql<boolean>`${bookStorageFolders.folderCreatedAt} is not null`,
};

@Injectable()
export class StorageFoldersRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findLibraryFolder(libraryId: number): Promise<LibraryStorageFolder | null> {
    const [row] = await this.db.select().from(libraryStorageFolders).where(eq(libraryStorageFolders.libraryId, libraryId)).limit(1);
    return row ?? null;
  }

  /** The library's name and the local folder it was given, or null when the library is gone. */
  async findLibrary(libraryId: number): Promise<{ name: string; path: string | null } | null> {
    const [row] = await this.db
      .select({ name: libraries.name, path: libraryFolders.path })
      .from(libraries)
      .leftJoin(libraryFolders, eq(libraryFolders.libraryId, libraries.id))
      .where(eq(libraries.id, libraryId))
      .orderBy(asc(libraryFolders.id))
      .limit(1);
    return row ?? null;
  }

  async isLibraryFolderNameTaken(folderName: string): Promise<boolean> {
    const rows = await this.db
      .select({ libraryId: libraryStorageFolders.libraryId })
      .from(libraryStorageFolders)
      .where(sql`lower(${libraryStorageFolders.folderName}) = lower(${folderName})`)
      .limit(1);
    return rows.length > 0;
  }

  /** Does nothing when the library already has a folder or another library took the name. */
  async insertLibraryFolder(libraryId: number, folderName: string): Promise<void> {
    await this.db.insert(libraryStorageFolders).values({ libraryId, folderName }).onConflictDoNothing();
  }

  async markLibraryFolderReady(libraryId: number): Promise<void> {
    await this.db.update(libraryStorageFolders).set({ folderCreatedAt: new Date() }).where(eq(libraryStorageFolders.libraryId, libraryId));
  }

  async setDeleteFiles(libraryId: number, deleteFiles: boolean): Promise<void> {
    await this.db.update(libraryStorageFolders).set({ deleteFiles }).where(eq(libraryStorageFolders.libraryId, libraryId));
  }

  async libraryIdsWithoutReadyFolder(): Promise<number[]> {
    const rows = await this.db
      .select({ id: libraries.id })
      .from(libraries)
      .leftJoin(libraryStorageFolders, eq(libraryStorageFolders.libraryId, libraries.id))
      .where(isNull(libraryStorageFolders.folderCreatedAt));
    return rows.map((row) => row.id);
  }

  /** Every library folder ever used, with whether its library still exists. */
  async libraryFolderStates(): Promise<{ libraryId: number; folderName: string; exists: boolean; deleteFiles: boolean }[]> {
    return this.db
      .select({
        libraryId: libraryStorageFolders.libraryId,
        folderName: libraryStorageFolders.folderName,
        exists: sql<boolean>`${libraries.id} is not null`,
        deleteFiles: libraryStorageFolders.deleteFiles,
      })
      .from(libraryStorageFolders)
      .leftJoin(libraries, eq(libraries.id, libraryStorageFolders.libraryId));
  }

  async deleteLibraryFolders(libraryIds: number[]): Promise<void> {
    if (libraryIds.length === 0) return;
    await this.db.delete(libraryStorageFolders).where(inArray(libraryStorageFolders.libraryId, libraryIds));
  }

  async findBookFolder(bookId: number): Promise<BookFolderRow | null> {
    const [row] = await this.db
      .select(bookFolderColumns)
      .from(bookStorageFolders)
      .innerJoin(libraryStorageFolders, eq(libraryStorageFolders.libraryId, bookStorageFolders.libraryId))
      .where(eq(bookStorageFolders.bookId, bookId))
      .limit(1);
    return row ?? null;
  }

  async findBookNaming(bookId: number): Promise<BookNaming | null> {
    const [row] = await this.db
      .select({ libraryId: books.libraryId, title: bookMetadata.title, author: authors.name })
      .from(books)
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .leftJoin(bookAuthors, eq(bookAuthors.bookId, books.id))
      .leftJoin(authors, eq(authors.id, bookAuthors.authorId))
      .where(eq(books.id, bookId))
      .orderBy(asc(bookAuthors.displayOrder))
      .limit(1);
    return row ?? null;
  }

  async insertBookFolder(bookId: number, libraryId: number, folderName: string): Promise<void> {
    await this.db.insert(bookStorageFolders).values({ bookId, libraryId, folderName }).onConflictDoNothing({ target: bookStorageFolders.bookId });
  }

  async moveBookFolder(bookId: number, libraryId: number): Promise<void> {
    await this.db.update(bookStorageFolders).set({ libraryId, folderCreatedAt: null }).where(eq(bookStorageFolders.bookId, bookId));
  }

  async markBookFolderReady(bookId: number): Promise<void> {
    await this.db.update(bookStorageFolders).set({ folderCreatedAt: new Date() }).where(eq(bookStorageFolders.bookId, bookId));
  }

  /** Books whose folder is missing, not created yet, or still under the library they were moved out of. */
  async bookIdsNeedingFolder(addedBefore: Date, limit: number): Promise<number[]> {
    const rows = await this.db
      .select({ id: books.id })
      .from(books)
      .leftJoin(bookStorageFolders, eq(bookStorageFolders.bookId, books.id))
      .where(
        and(
          lt(books.addedAt, addedBefore),
          sql`(${bookStorageFolders.folderCreatedAt} is null or ${bookStorageFolders.libraryId} <> ${books.libraryId})`,
        ),
      )
      .orderBy(asc(books.id))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  /** Books with a stored file outside their own folder, which a move or a merge leaves behind. */
  async bookIdsWithMisplacedFiles(librariesPrefix: string, limit: number): Promise<number[]> {
    const rows = await this.db
      .selectDistinct({ id: bookFiles.bookId })
      .from(bookFileObjects)
      .innerJoin(bookFiles, eq(bookFiles.id, bookFileObjects.bookFileId))
      .innerJoin(bookStorageFolders, eq(bookStorageFolders.bookId, bookFiles.bookId))
      .innerJoin(libraryStorageFolders, eq(libraryStorageFolders.libraryId, bookStorageFolders.libraryId))
      .where(
        sql`not starts_with(${bookFileObjects.objectKey}, ${librariesPrefix} || ${libraryStorageFolders.folderName} || '/' || ${bookStorageFolders.folderName} || '/')`,
      )
      .orderBy(asc(bookFiles.bookId))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  async bookIdsByFolderName(libraryId: number, folderNames: string[]): Promise<Map<string, number>> {
    if (folderNames.length === 0) return new Map();
    const rows = await this.db
      .select({ folderName: bookStorageFolders.folderName, bookId: bookStorageFolders.bookId })
      .from(bookStorageFolders)
      .innerJoin(books, and(eq(books.id, bookStorageFolders.bookId), eq(books.libraryId, bookStorageFolders.libraryId)))
      .where(and(eq(bookStorageFolders.libraryId, libraryId), inArray(bookStorageFolders.folderName, folderNames)));
    return new Map(rows.map((row) => [row.folderName, row.bookId]));
  }

  /** Folders of books that were deleted, lowest book id first. */
  async findOrphanBookFolders(afterBookId: number, limit: number): Promise<BookFolderRow[]> {
    return this.db
      .select(bookFolderColumns)
      .from(bookStorageFolders)
      .innerJoin(libraryStorageFolders, eq(libraryStorageFolders.libraryId, bookStorageFolders.libraryId))
      .where(
        and(
          gt(bookStorageFolders.bookId, afterBookId),
          notExists(this.db.select({ id: books.id }).from(books).where(eq(books.id, bookStorageFolders.bookId))),
        ),
      )
      .orderBy(asc(bookStorageFolders.bookId))
      .limit(limit);
  }

  async deleteBookFolders(bookIds: number[]): Promise<void> {
    if (bookIds.length === 0) return;
    await this.db.delete(bookStorageFolders).where(inArray(bookStorageFolders.bookId, bookIds));
  }
}
