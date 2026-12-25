import { Inject, Injectable, Logger } from '@nestjs/common';
import { utimes } from 'fs/promises';
import type { Readable } from 'stream';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { BookFileObject } from '../../db/cloud-schema';
import { BookFileObjectsRepository, type CloudBookFileRow } from './book-file-objects.repository';
import { CloudStorageSettings } from './cloud-storage.settings';
import { sha256OfFile, statOrNull, walkFiles, type WalkedFile } from './fs-walk';
import { LocalCacheService } from './local-cache.service';
import { contentTypeFor, librariesPrefix, libraryFolderKey, numberedKey, pathInBook } from './object-keys';
import { STORAGE_PROVIDER, type ByteRange, type StorageProvider, type StoredObject } from './providers/storage-provider';
import { SingleFlight } from './single-flight';
import { StorageFoldersRepository } from './storage-folders.repository';
import { StorageFoldersService, type BookNamingHint } from './storage-folders.service';

const AUDIO_FORMATS = new Set(['mp3', 'm4a', 'm4b', 'ogg', 'opus', 'flac', 'aac', 'wav']);
const STABLE_AFTER_MS = 3_000;
const PATH_LOOKUP_BATCH = 200;
const ORPHAN_PAGE = 500;
const MAINTENANCE_BATCH = 200;
/** A new upload names its own folder from the file's metadata; the sync loop only picks up what it left. */
const NEW_BOOK_GRACE_MS = 5 * 60_000;
const MAX_KEY_ATTEMPTS = 1000;

/** A file already in storage whose book_files row is not written yet. */
export interface StoredNewFile {
  path: string;
  object: Omit<BookFileObject, 'bookFileId' | 'uploadedAt'>;
  /** False when the object was there before, so a failed import must leave it alone. */
  uploaded: boolean;
}

export interface SyncPassResult {
  scanned: number;
  uploaded: number;
  unmatched: number;
  failed: number;
}

function errorFields(err: unknown): string {
  const errorClass = err instanceof Error ? err.name : 'Error';
  return `errorClass=${errorClass} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}"`;
}

/**
 * Keeps book files in object storage and on local disk in step. Object storage is the source of
 * truth; book_files.absolute_path is where this dyno keeps its local copy when it needs one.
 */
@Injectable()
export class BookFileSyncService {
  private readonly logger = new Logger(BookFileSyncService.name);
  private readonly hydrations = new SingleFlight<void>();
  private readonly uploads = new SingleFlight<BookFileObject>();
  private readonly placements = new SingleFlight<number>();
  private readonly sweeps = new SingleFlight<number>();
  /** Local files stored ahead of their row, which the sync pass must not upload a second time. */
  private readonly unlinkedPaths = new Set<string>();

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly repo: BookFileObjectsRepository,
    private readonly cache: LocalCacheService,
    private readonly folders: StorageFoldersService,
    private readonly folderRepo: StorageFoldersRepository,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider | null,
  ) {}

  private get provider(): StorageProvider | null {
    return this.settings.enabled ? this.storage : null;
  }

  /** Size and source mtime from the object row, for routes that would otherwise stat the local file. */
  async describe(bookFileId: number): Promise<{ size: number; mtimeMs: number } | null> {
    if (!this.provider) return null;
    const object = await this.repo.findObject(bookFileId);
    return object ? { size: object.sizeBytes, mtimeMs: object.sourceMtimeMs } : null;
  }

  async findObject(bookFileId: number): Promise<BookFileObject | null> {
    if (!this.provider) return null;
    return this.repo.findObject(bookFileId);
  }

  async openStream(object: BookFileObject, range?: ByteRange): Promise<Readable> {
    if (!this.provider) throw new Error('Cloud storage is disabled');
    return this.provider.getStream(object.objectKey, range);
  }

  async presignDownload(object: BookFileObject, contentDisposition: string | undefined, contentType: string | undefined): Promise<string | null> {
    if (!this.provider) return null;
    return this.provider.presignGet(object.objectKey, { expiresIn: this.settings.config.presignTtlSeconds, contentDisposition, contentType });
  }

  async ensureLocal(bookFileId: number): Promise<void> {
    if (!this.provider) return;
    const file = await this.repo.findFile(bookFileId);
    if (file) await this.ensureFileLocal(file);
  }

  /** Every non-audio file of a book: readers, device downloads and metadata reads need the whole file. */
  async ensureBookLocal(bookId: number, options: { includeAudio?: boolean } = {}): Promise<void> {
    if (!this.provider) return;
    const files = await this.repo.findFilesForBook(bookId);
    for (const file of files) {
      if (!options.includeAudio && AUDIO_FORMATS.has((file.format ?? '').toLowerCase())) continue;
      await this.ensureFileLocal(file);
    }
  }

  private ensureFileLocal(file: CloudBookFileRow): Promise<void> {
    return this.hydrations.run(file.absolutePath, () => this.hydrate(file));
  }

  private async hydrate(file: CloudBookFileRow): Promise<void> {
    const provider = this.provider;
    if (!provider) return;
    const object = await this.repo.findObject(file.id);
    if (!object) return;
    const local = await statOrNull(file.absolutePath);
    if (local && local.size === object.sizeBytes) {
      const known = this.cache.get(file.absolutePath);
      if (known) this.cache.touch(file.absolutePath);
      else this.cache.record(file.absolutePath, 'book', local.size, local.mtimeMs);
      return;
    }

    const event = 'cloud_storage.hydrate_book_file';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] bookFileId=${file.id} bookId=${file.bookId} sizeBytes=${object.sizeBytes} - hydrating book file`);
    try {
      await provider.downloadToFile(object.objectKey, file.absolutePath);
      const mtime = new Date(object.sourceMtimeMs);
      await utimes(file.absolutePath, mtime, mtime);
      this.cache.record(file.absolutePath, 'book', object.sizeBytes, object.sourceMtimeMs);
      this.logger.log(`[${event}] [end] bookFileId=${file.id} bookId=${file.bookId} durationMs=${Date.now() - startedAt} - book file hydrated`);
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] bookFileId=${file.id} bookId=${file.bookId} durationMs=${Date.now() - startedAt} ${errorFields(err)} - hydration failed`,
      );
      throw err;
    }
  }

  /**
   * Uploads book files that exist locally but not (or not in this version) in object storage:
   * new uploads, files rewritten by metadata write-back, files renamed by naming patterns.
   */
  async syncPass(now = Date.now()): Promise<SyncPassResult> {
    const result: SyncPassResult = { scanned: 0, uploaded: 0, unmatched: 0, failed: 0 };
    if (!this.provider) return result;

    const roots = await this.repo.libraryFolderPaths();
    const candidates: WalkedFile[] = [];
    for (const root of roots) {
      for (const walked of await walkFiles(root)) {
        result.scanned += 1;
        const known = this.cache.get(walked.path);
        if (known && known.size === walked.stats.size && known.mtimeMs === walked.stats.mtimeMs) continue;
        if (now - walked.stats.mtimeMs < STABLE_AFTER_MS || this.unlinkedPaths.has(walked.path)) continue;
        candidates.push(walked);
      }
    }

    for (let i = 0; i < candidates.length; i += PATH_LOOKUP_BATCH) {
      const batch = candidates.slice(i, i + PATH_LOOKUP_BATCH);
      const rows = await this.repo.findFilesByPaths(batch.map((c) => c.path));
      const byPath = new Map(rows.map((row) => [row.absolutePath, row]));
      for (const walked of batch) {
        const row = byPath.get(walked.path);
        if (!row) {
          result.unmatched += 1;
          continue;
        }
        const object = row.object;
        if (object && object.sizeBytes === walked.stats.size && object.sourceMtimeMs === Math.trunc(walked.stats.mtimeMs)) {
          this.cache.record(walked.path, 'book', walked.stats.size, walked.stats.mtimeMs);
          continue;
        }
        try {
          await this.upload(row, walked.path, walked.stats.size, walked.stats.mtimeMs, object);
          result.uploaded += 1;
        } catch {
          result.failed += 1;
        }
      }
    }
    return result;
  }

  upload(row: CloudBookFileRow, path: string, size: number, mtimeMs: number, existing: BookFileObject | null): Promise<BookFileObject> {
    return this.uploads.run(String(row.id), () => this.uploadOnce(row, path, size, mtimeMs, existing));
  }

  /** A key in the book's folder that would not overwrite a file BookOrbit does not know about. */
  private async freeKey(wanted: string, bookFileId: number | null): Promise<string> {
    const provider = this.provider;
    if (!provider) throw new Error('Cloud storage is disabled');
    for (let number = 1; number <= MAX_KEY_ATTEMPTS; number += 1) {
      const key = numberedKey(wanted, number);
      const owner = await this.repo.findByKey(key);
      if (owner ? owner.bookFileId === bookFileId : (await provider.head(key)) === null) return key;
    }
    throw new Error('No free name for this file in the book folder');
  }

  private async bookFolderKey(bookId: number, hint?: BookNamingHint): Promise<string> {
    const folder = await this.folders.ensureBookFolder(bookId, hint);
    if (!folder) throw new Error(`Book ${bookId} no longer exists`);
    return this.folders.keyOf(folder);
  }

  private isLibraryKey(key: string): boolean {
    return key.startsWith(librariesPrefix(this.settings.config.baseFolder));
  }

  private async uploadOnce(
    row: CloudBookFileRow,
    path: string,
    size: number,
    mtimeMs: number,
    existing: BookFileObject | null,
  ): Promise<BookFileObject> {
    const provider = this.provider;
    if (!provider) throw new Error('Cloud storage is disabled');
    const event = 'cloud_storage.upload_book_file';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] bookFileId=${row.id} bookId=${row.bookId} sizeBytes=${size} replace=${!!existing} - uploading book file`);
    try {
      const sha256 = await sha256OfFile(path);
      const folderKey = await this.bookFolderKey(row.bookId);
      const inPlace = existing?.objectKey.startsWith(folderKey) ? existing.objectKey : null;
      const key = inPlace ?? (await this.freeKey(folderKey + pathInBook(row.bookFolderPath, path), row.id));
      const contentType = contentTypeFor(path);
      const stored = await provider.putFile(key, path, contentType);
      const object = {
        bookFileId: row.id,
        objectKey: key,
        sizeBytes: size,
        sourceMtimeMs: Math.trunc(mtimeMs),
        sha256,
        etag: stored.etag,
        contentType,
        uploadedAt: new Date(),
      };
      await this.repo.upsertObject(object);
      this.cache.record(path, 'book', size, mtimeMs);
      if (existing && existing.objectKey !== key && this.isLibraryKey(existing.objectKey)) await provider.delete([existing.objectKey]);
      this.logger.log(
        `[${event}] [end] bookFileId=${row.id} bookId=${row.bookId} durationMs=${Date.now() - startedAt} sizeBytes=${size} - book file uploaded`,
      );
      return object;
    } catch (err) {
      this.logger.error(
        `[${event}] [fail] bookFileId=${row.id} bookId=${row.bookId} durationMs=${Date.now() - startedAt} ${errorFields(err)} - book file upload failed`,
      );
      throw err;
    }
  }

  /** Uploads a book's local files right away instead of waiting for the next pass, and throws when one fails. */
  async uploadBookNow(bookId: number, hint?: BookNamingHint): Promise<number> {
    if (!this.provider) return 0;
    await this.folders.ensureBookFolder(bookId, hint);
    const files = await this.repo.findFilesForBook(bookId);
    const rows = await this.repo.findFilesByPaths(files.map((file) => file.absolutePath));
    let uploaded = 0;
    for (const row of rows) {
      const stats = await statOrNull(row.absolutePath);
      if (!stats) continue;
      if (row.object && row.object.sizeBytes === stats.size && row.object.sourceMtimeMs === Math.trunc(stats.mtimeMs)) continue;
      await this.upload(row, row.absolutePath, stats.size, stats.mtimeMs, row.object);
      uploaded += 1;
    }
    return uploaded;
  }

  /**
   * Uploads files that write-back or a rename just changed, so the edit does not wait for the next
   * sync pass and is not lost if the dyno restarts first. A failure is logged and left to that pass.
   */
  async uploadAfterLocalChange(bookId: number): Promise<void> {
    if (!this.provider) return;
    try {
      await this.uploadBookNow(bookId);
    } catch (err) {
      this.logger.warn(`[cloud_storage.upload_changed_book_files] [fail] bookId=${bookId} ${errorFields(err)} - upload after local change failed`);
    }
  }

  /**
   * Stores a file before its book_files row is written, so an upload is only accepted once storage has
   * it. `stored` names an object already in the book's folder, which is then used as it is.
   */
  async storeNewFile(bookId: number, bookFolderPath: string, path: string, stored?: StoredObject): Promise<StoredNewFile | null> {
    const provider = this.provider;
    if (!provider) return null;
    this.unlinkedPaths.add(path);
    try {
      const stats = await statOrNull(path);
      if (!stats) throw new Error('The uploaded file is gone');
      const sha256 = await sha256OfFile(path);
      const contentType = contentTypeFor(path);
      const object =
        stored ??
        (await provider.putFile(await this.freeKey((await this.bookFolderKey(bookId)) + pathInBook(bookFolderPath, path), null), path, contentType));
      return {
        path,
        uploaded: !stored,
        object: { objectKey: object.key, sizeBytes: stats.size, sourceMtimeMs: Math.trunc(stats.mtimeMs), sha256, etag: object.etag, contentType },
      };
    } catch (err) {
      this.unlinkedPaths.delete(path);
      this.logger.error(`[cloud_storage.store_new_file] [fail] bookId=${bookId} ${errorFields(err)} - new file not stored`);
      throw err;
    }
  }

  async linkNewFile(file: StoredNewFile): Promise<void> {
    try {
      const [row] = await this.repo.findFilesByPaths([file.path]);
      if (!row) throw new Error('The stored file has no book file row');
      await this.repo.upsertObject({ ...file.object, bookFileId: row.id, uploadedAt: new Date() });
      this.cache.record(file.path, 'book', file.object.sizeBytes, file.object.sourceMtimeMs);
    } finally {
      this.unlinkedPaths.delete(file.path);
    }
  }

  async discardNewFile(file: StoredNewFile): Promise<void> {
    this.unlinkedPaths.delete(file.path);
    if (!file.uploaded) return;
    try {
      await this.provider?.delete([file.object.objectKey]);
    } catch (err) {
      this.logger.warn(`[cloud_storage.discard_new_file] [fail] ${errorFields(err)} - refused upload left in storage`);
    }
  }

  /** Brings a book's folder and stored files to where its library and book now say they belong. */
  placeBook(bookId: number): Promise<number> {
    return this.placements.run(String(bookId), () => this.placeOnce(bookId));
  }

  private async placeOnce(bookId: number): Promise<number> {
    const provider = this.provider;
    if (!provider) return 0;
    const before = await this.folderRepo.findBookFolder(bookId);
    const folder = await this.folders.ensureBookFolder(bookId);
    if (!folder) return 0;
    const folderKey = this.folders.keyOf(folder);
    let moved = 0;
    for (const file of await this.repo.findFilesForBook(bookId)) {
      const object = await this.repo.findObject(file.id);
      if (!object || object.objectKey.startsWith(folderKey)) continue;
      const key = await this.freeKey(folderKey + pathInBook(file.bookFolderPath, file.absolutePath), file.id);
      const copy = await provider.copy(object.objectKey, key, object.contentType ?? contentTypeFor(key));
      await this.repo.upsertObject({ ...object, objectKey: key, etag: copy.etag });
      if (this.isLibraryKey(object.objectKey)) await provider.delete([object.objectKey]);
      moved += 1;
    }
    const oldFolderKey = before && this.folders.keyOf(before);
    if (oldFolderKey && oldFolderKey !== folderKey) await this.folders.deleteFolders([oldFolderKey]);
    return moved;
  }

  /** placeBook for books a move or merge just changed; what fails is retried by the sync loop. */
  async placeBooks(bookIds: number[]): Promise<number> {
    const event = 'cloud_storage.place_book';
    let moved = 0;
    for (const bookId of bookIds) {
      const startedAt = Date.now();
      try {
        const files = await this.placeBook(bookId);
        moved += files;
        if (files > 0)
          this.logger.log(
            `[${event}] [end] bookId=${bookId} durationMs=${Date.now() - startedAt} movedFiles=${files} - stored files moved to the book folder`,
          );
      } catch (err) {
        this.logger.warn(`[${event}] [fail] bookId=${bookId} durationMs=${Date.now() - startedAt} ${errorFields(err)} - book folder not up to date`);
      }
    }
    return moved;
  }

  /** Creates the folders and finishes the file moves that an earlier failure or restart left open. */
  async maintainFolders(now = Date.now()): Promise<void> {
    if (!this.provider) return;
    for (const libraryId of await this.folderRepo.libraryIdsWithoutReadyFolder()) await this.folders.ensureLibraryFolder(libraryId);
    const prefix = librariesPrefix(this.settings.config.baseFolder);
    const pending = await this.folderRepo.bookIdsNeedingFolder(new Date(now - NEW_BOOK_GRACE_MS), MAINTENANCE_BATCH);
    const misplaced = await this.folderRepo.bookIdsWithMisplacedFiles(prefix, MAINTENANCE_BATCH);
    await this.placeBooks([...new Set([...pending, ...misplaced])]);
  }

  /** Deletes the stored files and folders of deleted books. A deleted library's are kept unless its files were to go too. */
  sweepOrphans(): Promise<number> {
    return this.sweeps.run('orphans', () => this.sweepOnce());
  }

  private async sweepOnce(): Promise<number> {
    const provider = this.provider;
    if (!provider) return 0;
    const event = 'cloud_storage.sweep_book_file_orphans';
    const startedAt = Date.now();
    const base = this.settings.config.baseFolder;
    let removed = 0;
    let folders = 0;
    let after = 0;
    try {
      for (;;) {
        const orphans = await this.repo.findOrphans(after, ORPHAN_PAGE);
        if (orphans.length === 0) break;
        // Read after the orphans: a library deleted in between must already count as deleted here.
        const deletable = await this.deletableLibraryPrefixes();
        const keys = orphans.map((o) => o.objectKey).filter((key) => deletable.some((prefix) => key.startsWith(prefix)));
        if (keys.length > 0) await provider.delete(keys);
        await this.repo.deleteObjects(orphans.map((o) => o.bookFileId));
        removed += keys.length;
        after = orphans.at(-1)!.bookFileId;
      }
      after = 0;
      for (;;) {
        const orphans = await this.folderRepo.findOrphanBookFolders(after, ORPHAN_PAGE);
        if (orphans.length === 0) break;
        const deletable = await this.deletableLibraryPrefixes();
        const keys = orphans.map((o) => this.folders.keyOf(o)).filter((key) => deletable.some((prefix) => key.startsWith(prefix)));
        await this.folders.deleteFolders(keys);
        await this.folderRepo.deleteBookFolders(orphans.map((o) => o.bookId));
        folders += keys.length;
        after = orphans.at(-1)!.bookId;
      }
      const gone = (await this.folderRepo.libraryFolderStates()).filter((library) => !library.exists && library.deleteFiles);
      await this.folders.deleteFolders(gone.map((library) => libraryFolderKey(base, library.folderName)));
      await this.folderRepo.deleteLibraryFolders(gone.map((library) => library.libraryId));
      if (removed + folders + gone.length > 0)
        this.logger.log(
          `[${event}] [end] durationMs=${Date.now() - startedAt} removedFiles=${removed} removedBookFolders=${folders} removedLibraryFolders=${gone.length} - files of deleted books removed`,
        );
      return removed;
    } catch (err) {
      this.logger.error(`[${event}] [fail] durationMs=${Date.now() - startedAt} removedFiles=${removed} ${errorFields(err)} - orphan sweep failed`);
      throw err;
    }
  }

  private async deletableLibraryPrefixes(): Promise<string[]> {
    const base = this.settings.config.baseFolder;
    const libraries = await this.folderRepo.libraryFolderStates();
    return libraries.filter((library) => library.exists || library.deleteFiles).map((library) => libraryFolderKey(base, library.folderName));
  }

  /** Sweeps without making the caller wait or fail; the periodic sweep covers what goes wrong. */
  sweepSoon(): void {
    if (!this.provider) return;
    // A sweep already running may be past what was just deleted, so another follows it.
    const running = this.sweeps.get('orphans');
    void Promise.resolve(running)
      .catch(() => undefined)
      .then(() => this.sweepOrphans())
      .catch(() => undefined);
  }
}
