import { Inject, Injectable, Logger } from '@nestjs/common';
import { utimes } from 'fs/promises';
import { basename } from 'path';
import type { Readable } from 'stream';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { BookFileObject } from '../../db/cloud-schema';
import { BookFileObjectsRepository, type CloudBookFileRow } from './book-file-objects.repository';
import { CloudStorageSettings } from './cloud-storage.settings';
import { sha256OfFile, statOrNull, walkFiles, type WalkedFile } from './fs-walk';
import { LocalCacheService } from './local-cache.service';
import { bookFileKey, contentTypeFor, isOwnKey } from './object-keys';
import { STORAGE_PROVIDER, type ByteRange, type StorageProvider, type StoredObject } from './providers/storage-provider';
import { SingleFlight } from './single-flight';

const AUDIO_FORMATS = new Set(['mp3', 'm4a', 'm4b', 'ogg', 'opus', 'flac', 'aac', 'wav']);
const STABLE_AFTER_MS = 3_000;
const PATH_LOOKUP_BATCH = 200;
const ORPHAN_PAGE = 500;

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

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly repo: BookFileObjectsRepository,
    private readonly cache: LocalCacheService,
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
        if (now - walked.stats.mtimeMs < STABLE_AFTER_MS) continue;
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

  async upload(row: CloudBookFileRow, path: string, size: number, mtimeMs: number, existing: BookFileObject | null): Promise<BookFileObject> {
    const provider = this.provider;
    if (!provider) throw new Error('Cloud storage is disabled');
    const event = 'cloud_storage.upload_book_file';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] bookFileId=${row.id} bookId=${row.bookId} sizeBytes=${size} replace=${!!existing} - uploading book file`);
    try {
      const sha256 = await sha256OfFile(path);
      // A file linked in place from another app's folder is never overwritten: a changed copy gets its own key.
      const keyPrefix = this.settings.config.keyPrefix;
      const key =
        existing && isOwnKey(keyPrefix, existing.objectKey) ? existing.objectKey : bookFileKey(keyPrefix, row.bookId, row.publicId, basename(path));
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

  /** Uploads a book's local files right away instead of waiting for the next pass; used by the inbox import. */
  async uploadBookNow(bookId: number): Promise<number> {
    if (!this.provider) return 0;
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

  /** Points a freshly imported book's file at an object that already exists in another app's folder. */
  async linkBookToObject(bookId: number, object: StoredObject, sha256: string): Promise<boolean> {
    const [file] = await this.repo.findFilesForBook(bookId);
    const stats = file ? await statOrNull(file.absolutePath) : null;
    if (!file || !stats) return false;
    await this.repo.upsertObject({
      bookFileId: file.id,
      objectKey: object.key,
      sizeBytes: stats.size,
      sourceMtimeMs: Math.trunc(stats.mtimeMs),
      sha256,
      etag: object.etag,
      contentType: contentTypeFor(object.key),
      uploadedAt: new Date(),
    });
    this.cache.record(file.absolutePath, 'book', stats.size, stats.mtimeMs);
    return true;
  }

  /** Deletes objects whose book file row was deleted upstream. Linked objects of other apps are only forgotten. */
  async sweepOrphans(): Promise<number> {
    const provider = this.provider;
    if (!provider) return 0;
    const event = 'cloud_storage.sweep_book_file_orphans';
    const startedAt = Date.now();
    let removed = 0;
    let after = 0;
    try {
      for (;;) {
        const orphans = await this.repo.findOrphans(after, ORPHAN_PAGE);
        if (orphans.length === 0) break;
        const keyPrefix = this.settings.config.keyPrefix;
        const owned = orphans.map((o) => o.objectKey).filter((key) => isOwnKey(keyPrefix, key));
        if (owned.length > 0) await provider.delete(owned);
        await this.repo.deleteObjects(orphans.map((o) => o.bookFileId));
        removed += orphans.length;
        after = orphans.at(-1)!.bookFileId;
      }
      if (removed > 0)
        this.logger.log(`[${event}] [end] durationMs=${Date.now() - startedAt} removedCount=${removed} - orphaned book file objects deleted`);
      return removed;
    } catch (err) {
      this.logger.error(`[${event}] [fail] durationMs=${Date.now() - startedAt} removedCount=${removed} ${errorFields(err)} - orphan sweep failed`);
      throw err;
    }
  }
}
