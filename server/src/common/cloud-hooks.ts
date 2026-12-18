import type { FastifyReply } from 'fastify';

import type { FileConditionalHeaders } from './utils/file-range.utils';

export interface FileResponseTarget {
  id: number;
  path: string;
  size: number;
  mtimeMs: number;
}

export interface CloudLibrarySyncProgress {
  setTotal: (total: number) => void;
  progress: (delta: { processed?: number; added?: number }) => void;
}

/**
 * Hook points that let the fork's cloud storage module (modules/cloud-storage) take over disk work
 * without changing upstream constructors. Upstream code calls these at a handful of seams; every
 * default is a no-op, so with STORAGE_DRIVER unset behaviour is exactly upstream's. Each seam is
 * listed in docs/UPSTREAM_SYNC.md.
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
  /** Fetches a stored book file to its local path before metadata write-back or a rename changes it. */
  ensureBookFileLocal(bookFileId: number): Promise<void>;
  /** Uploads a book's files right after write-back or a rename changed them on local disk. */
  uploadChangedBookFiles(bookId: number): Promise<void>;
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
  ensureBookFileLocal: () => Promise.resolve(),
  uploadChangedBookFiles: () => Promise.resolve(),
  syncLibrary: () => Promise.resolve(null),
};

let current: CloudHooks = defaults;

export const cloudHooks: CloudHooks = {
  enabled: () => current.enabled(),
  describeBookFile: (id) => current.describeBookFile(id),
  respondWithBookFile: (reply, file, headers) => current.respondWithBookFile(reply, file, headers),
  hydrateAppDataDir: (dir) => current.hydrateAppDataDir(dir),
  ensureBookFileLocal: (id) => current.ensureBookFileLocal(id),
  uploadChangedBookFiles: (bookId) => current.uploadChangedBookFiles(bookId),
  syncLibrary: (libraryId, progress) => current.syncLibrary(libraryId, progress),
};

export function registerCloudHooks(hooks: CloudHooks | null): void {
  current = hooks ?? defaults;
}
