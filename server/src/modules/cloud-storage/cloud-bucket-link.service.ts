import { ConflictException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, rm, stat } from 'fs/promises';
import { basename, join } from 'path';
import type { Readable } from 'stream';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { UploadService } from '../upload/upload.service';
import { BookFileObjectsRepository } from './book-file-objects.repository';
import type { BookFileObject } from '../../db/cloud-schema';
import { CloudStorageSettings } from './cloud-storage.settings';
import { sha256OfFile } from './fs-walk';
import { LocalCacheService } from './local-cache.service';
import { contentTypeFor, isImportableBookKey, isOwnKey, sanitizeKeySegment } from './object-keys';
import { STORAGE_PROVIDER, type StorageProvider, type StoredObject } from './providers/storage-provider';

const LISTING_TTL_MS = 10 * 60_000;
const MAX_LISTED_OBJECTS = 50_000;
const MAX_FOLDERS = 1000;

export interface BucketBookObject {
  key: string;
  size: number;
}

/**
 * Lets other fork features use the book files of a bucket folder in place: list them, and link one
 * to a book that has no file yet. Linked objects are never changed or deleted (see isOwnKey).
 */
@Injectable()
export class CloudBucketLinkService {
  private readonly logger = new Logger(CloudBucketLinkService.name);
  private readonly listings = new Map<string, { at: number; objects: BucketBookObject[] }>();

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly repo: BookFileObjectsRepository,
    private readonly cache: LocalCacheService,
    private readonly moduleRef: ModuleRef,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider | null,
  ) {}

  enabled(): boolean {
    return this.settings.enabled && this.storage !== null;
  }

  private provider(): StorageProvider {
    if (!this.settings.enabled || !this.storage) throw new ServiceUnavailableException('Cloud storage is not enabled on this server');
    return this.storage;
  }

  /** Folders directly under a prefix, without BookOrbit's own folders. */
  async listFolders(prefix: string): Promise<string[]> {
    const keyPrefix = this.settings.config.keyPrefix;
    const folders = await this.provider().listFolders(prefix, MAX_FOLDERS);
    return folders.filter(
      (name) => sanitizeKeySegment(name) === name && !isOwnKey(keyPrefix, `${prefix}${name}/`) && !keyPrefix.startsWith(`${prefix}${name}/`),
    );
  }

  /** Every book file under a prefix, cached for a few minutes. Already linked files are left out unless asked for. */
  async listBookObjects(prefix: string, options: { fresh?: boolean; includeLinked?: boolean } = {}): Promise<BucketBookObject[]> {
    const cached = this.listings.get(prefix);
    let objects = cached && !options.fresh && Date.now() - cached.at < LISTING_TTL_MS ? cached.objects : null;
    if (!objects) {
      objects = await this.listAll(prefix);
      this.listings.set(prefix, { at: Date.now(), objects });
    }
    if (options.includeLinked) return objects;
    const linked = await this.repo.linkedKeysUnder(prefix);
    return objects.filter((object) => !linked.has(object.key));
  }

  /** The book each of these keys is linked to, for the keys that are linked. */
  async linkedBooks(keys: string[]): Promise<Map<string, number>> {
    return this.repo.bookIdsForKeys(keys);
  }

  /** The bucket key of each linked file of a book. */
  async linkedFiles(bookId: number): Promise<{ fileId: number; objectKey: string | null }[]> {
    const files = await this.repo.findFilesForBook(bookId);
    const keys = await Promise.all(files.map((file) => this.repo.findObject(file.id)));
    return files.map((file, i) => ({ fileId: file.id, objectKey: keys[i]?.objectKey ?? null }));
  }

  private async listAll(prefix: string): Promise<BucketBookObject[]> {
    const event = 'cloud_storage.bucket_list';
    const startedAt = Date.now();
    const provider = this.provider();
    const keyPrefix = this.settings.config.keyPrefix;
    const objects: BucketBookObject[] = [];
    let token: string | null = null;
    try {
      do {
        const page = await provider.list(prefix, token);
        for (const object of page.objects) {
          if (isImportableBookKey(object.key) && !isOwnKey(keyPrefix, object.key)) objects.push({ key: object.key, size: object.size });
        }
        token = page.nextToken;
      } while (token && objects.length < MAX_LISTED_OBJECTS);
      this.logger.log(
        `[${event}] [end] prefix="${sanitizeLogValue(prefix)}" durationMs=${Date.now() - startedAt} objectCount=${objects.length} truncated=${token !== null} - bucket books listed`,
      );
      return objects;
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] prefix="${sanitizeLogValue(prefix)}" durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - listing bucket books failed`,
      );
      throw err;
    }
  }

  /**
   * Adds a bucket file to a book as one of its files, through the upload pipeline (so a book with
   * no file becomes present), and links the new file row to the object in place. Nothing is copied
   * back to the bucket.
   */
  async attachToBook(
    bookId: number,
    key: string,
    user: RequestUser,
    options: { takeOver?: boolean } = {},
  ): Promise<{ fileId: number; releasedFromBookId: number | null }> {
    let releasedFromBookId: number | null = null;
    const added = await this.linkThroughUpload(
      'cloud_storage.bucket_attach',
      `bookId=${bookId}`,
      key,
      user,
      async (filename, stream) => {
        const file = await this.moduleRef.get(UploadService, { strict: false }).addFileToBook(bookId, filename, stream, user);
        return { fileId: file.id };
      },
      async (existing) => {
        const file = await this.repo.findFile(existing.bookFileId);
        if (file?.bookId === bookId) return { fileId: existing.bookFileId };
        if (!file || !options.takeOver || isOwnKey(this.settings.config.keyPrefix, existing.objectKey)) return null;
        const [owner, target] = await Promise.all([this.repo.describeFileOwner(file.id), this.repo.libraryOfBook(bookId)]);
        if (!owner || owner.libraryId !== target) return null;
        // The same bucket file is already another book's in this library: it moves here, and that book keeps its other files.
        await this.moduleRef.get(BookService, { strict: false }).deleteFile(file.id, user);
        await this.repo.deleteObjects([file.id]);
        releasedFromBookId = file.bookId;
        return 'continue';
      },
    );
    return { fileId: added.fileId, releasedFromBookId };
  }

  /** Makes a new book in a library from a bucket file, linked in place like attachToBook. */
  async importAsBook(libraryId: number, folderId: number, key: string, user: RequestUser): Promise<{ bookId: number; fileId: number }> {
    return this.linkThroughUpload('cloud_storage.bucket_import', `libraryId=${libraryId}`, key, user, async (filename, stream) => {
      const uploaded = await this.moduleRef.get(UploadService, { strict: false }).upload(libraryId, folderId, filename, stream, user);
      const files = await this.repo.findFilesForBook(uploaded.bookId);
      const file = files.find((candidate) => basename(candidate.absolutePath) === uploaded.filename) ?? files.at(-1);
      if (!file) throw new ConflictException('The imported file was not recorded');
      return { bookId: uploaded.bookId, fileId: file.id };
    });
  }

  /**
   * Takes the files linked in place from the bucket off a book: their BookOrbit file rows and local
   * copies go, the bucket objects stay where they are and are free to link again. Files BookOrbit
   * stores itself (uploads) are kept. Returns how many files the book still has.
   */
  async detachFromBook(bookId: number, user: RequestUser, options: { except?: number[] } = {}): Promise<{ detached: number; remaining: number }> {
    const event = 'cloud_storage.bucket_detach';
    const startedAt = Date.now();
    const keyPrefix = this.settings.config.keyPrefix;
    this.logger.log(`[${event}] [start] bookId=${bookId} userId=${user.id} - detaching linked book files`);
    try {
      const files = await this.linkedFiles(bookId);
      const targets = files.filter(
        (file) => file.objectKey !== null && !isOwnKey(keyPrefix, file.objectKey) && !(options.except ?? []).includes(file.fileId),
      );
      const books = this.moduleRef.get(BookService, { strict: false });
      for (const file of targets) {
        await books.deleteFile(file.fileId, user);
        await this.repo.deleteObjects([file.fileId]);
      }
      const remaining = files.length - targets.length;
      this.logger.log(
        `[${event}] [end] bookId=${bookId} durationMs=${Date.now() - startedAt} detachedCount=${targets.length} remainingCount=${remaining} - linked book files detached`,
      );
      return { detached: targets.length, remaining };
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] bookId=${bookId} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - detaching linked book files failed`,
      );
      throw err;
    }
  }

  private async alreadyInBookOrbitMessage(bookFileId: number): Promise<string> {
    const where = await this.repo.describeFileOwner(bookFileId);
    return where
      ? `This file is already book "${where.title}" in library ${where.libraryName}`
      : `This file is already in BookOrbit (book file ${bookFileId})`;
  }

  private async linkThroughUpload<T extends { fileId: number }>(
    event: string,
    target: string,
    key: string,
    user: RequestUser,
    add: (filename: string, stream: Readable) => Promise<T>,
    onExisting?: (existing: BookFileObject) => Promise<T | 'continue' | null>,
  ): Promise<T> {
    const provider = this.provider();
    const keyPrefix = this.settings.config.keyPrefix;
    if (!isImportableBookKey(key) || isOwnKey(keyPrefix, key)) throw new ConflictException('This file cannot be linked to a book');

    const startedAt = Date.now();
    const workDir = join(this.settings.config.tmpDir, 'attach', randomUUID());
    this.logger.log(`[${event}] [start] ${target} userId=${user.id} key="${sanitizeLogValue(key)}" - linking bucket file`);
    try {
      const localPath = join(workDir, basename(key));
      await mkdir(workDir, { recursive: true });
      const object: StoredObject = await provider.downloadToFile(key, localPath);
      const { size } = await stat(localPath);
      const sha256 = await sha256OfFile(localPath);
      const existing = (await this.repo.findByKey(key)) ?? (await this.repo.findBySha256(sha256, size));
      if (existing) {
        const handled = onExisting ? await onExisting(existing) : null;
        if (handled === null) throw new ConflictException(await this.alreadyInBookOrbitMessage(existing.bookFileId));
        if (handled !== 'continue') return handled;
      }

      const added = await add(basename(key), createReadStream(localPath));
      const file = await this.repo.findFile(added.fileId);
      const local = file ? await stat(file.absolutePath).catch(() => null) : null;
      if (file && local) {
        await this.repo.upsertObject({
          bookFileId: file.id,
          objectKey: key,
          sizeBytes: local.size,
          sourceMtimeMs: Math.trunc(local.mtimeMs),
          sha256,
          etag: object.etag,
          contentType: contentTypeFor(key),
          uploadedAt: new Date(),
        });
        this.cache.record(file.absolutePath, 'book', local.size, local.mtimeMs);
      }
      this.logger.log(
        `[${event}] [end] ${target} fileId=${added.fileId} durationMs=${Date.now() - startedAt} sizeBytes=${size} - bucket file linked`,
      );
      return added;
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] ${target} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - linking bucket file failed`,
      );
      throw err;
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
}
