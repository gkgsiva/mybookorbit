import type { FastifyReply } from 'fastify';

import type { FileConditionalHeaders } from './utils/file-range.utils';

export interface FileResponseTarget {
  id: number;
  path: string;
  size: number;
  mtimeMs: number;
}

/** Keeps a stored upload and its database row in step; see storeNewBookFile. */
export interface StoredUpload {
  /** Call once the book file row exists. */
  link(): Promise<void>;
  /** Call when the row could not be written: takes the stored file back. */
  discard(): Promise<void>;
}

export interface CloudBookNaming {
  title?: string | null;
  author?: string | null;
}

export interface CloudObject {
  key: string;
  size: number;
  etag: string;
  lastModified: Date | null;
}

export interface CloudLibrarySyncProgress {
  setTotal: (total: number) => void;
  progress: (delta: { processed?: number; added?: number }) => void;
}

/**
 * Hook points that let the fork's cloud storage module (modules/cloud-storage) take over disk work
 * without changing upstream constructors. Upstream code calls these at a handful of seams; every
 * default is a no-op, so with STORAGE_DRIVER unset behaviour is exactly upstream's. Each seam is
 * listed in UPSTREAM_SYNC.md.
 */
export interface CloudHooks {
  /** True when book files and app data live in object storage and local disk is only a cache. */
  enabled(): boolean;
  /** Size and mtime of a stored book file, for routes that would stat a local copy that may be absent. */
  describeBookFile(bookFileId: number): Promise<{ size: number; mtimeMs: number } | null>;
  /** Answers a book file response from object storage; resolves false to fall back to the local file. */
  respondWithBookFile(reply: FastifyReply, file: FileResponseTarget, headers: FileConditionalHeaders): Promise<boolean>;
  /** Fetches an app data folder (such as a book's cover folder) before it is read or changed. */
  hydrateAppDataDir(absoluteDir: string): Promise<void>;
  /** Fetches one file of an app data folder, or the whole folder when that file is not stored. */
  hydrateAppDataFile(absolutePath: string, absoluteDir: string): Promise<void>;
  /** Fetches a stored book file to its local path before metadata write-back or a rename changes it. */
  ensureBookFileLocal(bookFileId: number): Promise<void>;
  /** Uploads a book's files right after write-back or a rename changed them on local disk. */
  uploadChangedBookFiles(bookId: number): Promise<void>;
  /** Folder in the bucket that holds the library folders, for display; null when files are on local disk. */
  librariesFolder(): string | null;
  /** The local folder for a library about to be created, in place of one the admin picks. */
  newLibraryPath(name: string): Promise<string>;
  /** Creates the library's storage folder. */
  libraryCreated(libraryId: number): Promise<void>;
  /** Creates the storage folder of a book that has only metadata so far. */
  bookCreated(bookId: number): Promise<void>;
  /** The local folder name for a book's first file; null leaves it to the naming pattern. */
  bookFolderName(bookId: number): Promise<string | null>;
  /** Stores a file headed for an existing book before its row is written; throws when storage refuses it. */
  storeNewBookFile(bookId: number, bookFolderPath: string, path: string, stored?: CloudObject): Promise<StoredUpload | null>;
  /** Stores the file of a book an upload just created; throws when storage refuses it. */
  storeUploadedBook(bookId: number, naming: CloudBookNaming): Promise<void>;
  /** Fetches all files of a book that is about to be moved or merged. */
  ensureBookLocal(bookId: number): Promise<void>;
  /** Moves stored files after books changed library or took over files of other books. */
  booksRearranged(bookIds: number[]): Promise<void>;
  /** Clears stored files whose rows were just deleted, in the background. */
  bookFilesRemoved(): void;
  /** Replaces a library folder scan; resolves null when the folder scan should run as usual. */
  syncLibrary(
    libraryId: number,
    progress: CloudLibrarySyncProgress,
  ): Promise<{ addedCount: number; updatedCount: number; missingCount: number } | null>;
}

const defaults: CloudHooks = {
  enabled: () => false,
  describeBookFile: () => Promise.resolve(null),
  respondWithBookFile: () => Promise.resolve(false),
  hydrateAppDataDir: () => Promise.resolve(),
  hydrateAppDataFile: () => Promise.resolve(),
  ensureBookFileLocal: () => Promise.resolve(),
  uploadChangedBookFiles: () => Promise.resolve(),
  librariesFolder: () => null,
  newLibraryPath: () => Promise.reject(new Error('Cloud storage is disabled')),
  libraryCreated: () => Promise.resolve(),
  bookCreated: () => Promise.resolve(),
  bookFolderName: () => Promise.resolve(null),
  storeNewBookFile: () => Promise.resolve(null),
  storeUploadedBook: () => Promise.resolve(),
  ensureBookLocal: () => Promise.resolve(),
  booksRearranged: () => Promise.resolve(),
  bookFilesRemoved: () => undefined,
  syncLibrary: () => Promise.resolve(null),
};

let current: CloudHooks = defaults;

export const cloudHooks: CloudHooks = {
  enabled: () => current.enabled(),
  describeBookFile: (id) => current.describeBookFile(id),
  respondWithBookFile: (reply, file, headers) => current.respondWithBookFile(reply, file, headers),
  hydrateAppDataDir: (dir) => current.hydrateAppDataDir(dir),
  hydrateAppDataFile: (path, dir) => current.hydrateAppDataFile(path, dir),
  ensureBookFileLocal: (id) => current.ensureBookFileLocal(id),
  uploadChangedBookFiles: (bookId) => current.uploadChangedBookFiles(bookId),
  librariesFolder: () => current.librariesFolder(),
  newLibraryPath: (name) => current.newLibraryPath(name),
  libraryCreated: (libraryId) => current.libraryCreated(libraryId),
  bookCreated: (bookId) => current.bookCreated(bookId),
  bookFolderName: (bookId) => current.bookFolderName(bookId),
  storeNewBookFile: (bookId, folder, path, stored) => current.storeNewBookFile(bookId, folder, path, stored),
  storeUploadedBook: (bookId, naming) => current.storeUploadedBook(bookId, naming),
  ensureBookLocal: (bookId) => current.ensureBookLocal(bookId),
  booksRearranged: (bookIds) => current.booksRearranged(bookIds),
  bookFilesRemoved: () => current.bookFilesRemoved(),
  syncLibrary: (libraryId, progress) => current.syncLibrary(libraryId, progress),
};

export function registerCloudHooks(hooks: CloudHooks | null): void {
  current = hooks ?? defaults;
}
