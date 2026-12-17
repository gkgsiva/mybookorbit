import { ConflictException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, rm, stat } from 'fs/promises';
import { basename, join } from 'path';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import { UploadService } from '../upload/upload.service';
import { BookFileObjectsRepository } from './book-file-objects.repository';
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

  /** Every book file under a prefix, cached for a few minutes. Already linked files are left out. */
  async listBookObjects(prefix: string, options: { fresh?: boolean } = {}): Promise<BucketBookObject[]> {
    const cached = this.listings.get(prefix);
    let objects = cached && !options.fresh && Date.now() - cached.at < LISTING_TTL_MS ? cached.objects : null;
    if (!objects) {
      objects = await this.listAll(prefix);
      this.listings.set(prefix, { at: Date.now(), objects });
    }
    const linked = await this.repo.linkedKeysUnder(prefix);
    return objects.filter((object) => !linked.has(object.key));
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
  async attachToBook(bookId: number, key: string, user: RequestUser): Promise<{ fileId: number }> {
    const provider = this.provider();
    const keyPrefix = this.settings.config.keyPrefix;
    if (!isImportableBookKey(key) || isOwnKey(keyPrefix, key)) throw new ConflictException('This file cannot be linked to a book');

    const event = 'cloud_storage.bucket_attach';
    const startedAt = Date.now();
    const workDir = join(this.settings.config.tmpDir, 'attach', randomUUID());
    this.logger.log(`[${event}] [start] bookId=${bookId} userId=${user.id} key="${sanitizeLogValue(key)}" - attaching bucket file`);
    try {
      const localPath = join(workDir, basename(key));
      await mkdir(workDir, { recursive: true });
      const object: StoredObject = await provider.downloadToFile(key, localPath);
      const { size } = await stat(localPath);
      const sha256 = await sha256OfFile(localPath);
      const existing = await this.repo.findBySha256(sha256, size);
      if (existing) throw new ConflictException(`This file is already in BookOrbit (book file ${existing.bookFileId})`);

      const added = await this.moduleRef
        .get(UploadService, { strict: false })
        .addFileToBook(bookId, basename(key), createReadStream(localPath), user);
      const file = await this.repo.findFile(added.id);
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
      this.listings.forEach((listing) => (listing.objects = listing.objects.filter((entry) => entry.key !== key)));
      this.logger.log(
        `[${event}] [end] bookId=${bookId} fileId=${added.id} durationMs=${Date.now() - startedAt} sizeBytes=${size} - bucket file attached`,
      );
      return { fileId: added.id };
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] bookId=${bookId} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - attaching bucket file failed`,
      );
      throw err;
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
}
