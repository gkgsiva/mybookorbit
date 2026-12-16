import { Inject, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, rm, stat } from 'fs/promises';
import { basename, join } from 'path';

import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import { UploadService } from '../upload/upload.service';
import { UserService } from '../user/user.service';
import { BookFileObjectsRepository } from './book-file-objects.repository';
import { BookFileSyncService } from './book-file-sync.service';
import { CloudStorageSettings } from './cloud-storage.settings';
import { sha256OfFile } from './fs-walk';
import { InboxItemsRepository } from './inbox-items.repository';
import { BucketMountService } from './bucket-mount.service';
import { inboxPrefix, isImportableBookKey, isOwnKey } from './object-keys';
import { STORAGE_PROVIDER, type StorageProvider, type StoredObject } from './providers/storage-provider';

const MAX_ATTEMPTS = 3;

export interface LibrarySyncHooks {
  setTotal?: (total: number) => void;
  progress?: (delta: { processed?: number; added?: number }) => void;
}

export interface LibrarySyncTotals {
  addedCount: number;
  updatedCount: number;
  missingCount: number;
}

type ItemOutcome = 'imported' | 'duplicate' | 'skipped' | 'failed';

/** inbox: objects are copied into BookOrbit and removed. linked: objects of another app's folder are used in place and never changed. */
interface SyncSource {
  prefix: string;
  mode: 'inbox' | 'linked';
}

function errorFields(err: unknown): { errorClass: string; message: string } {
  return { errorClass: err instanceof Error ? err.name : 'Error', message: err instanceof Error ? err.message : String(err) };
}

/**
 * The cloud replacement for a folder scan: imports every book waiting under inbox/<libraryId>/ in
 * the bucket through BookOrbit's normal upload pipeline (naming patterns, metadata, covers), then
 * removes it from the inbox. A library whose folder was picked under the bucket mount also imports
 * the books in that bucket folder, linking each file where it is instead of copying it. Each object
 * version is tracked in cloud_inbox_items, so a restarted dyno picks up where it stopped and never
 * imports the same bytes twice.
 */
@Injectable()
export class CloudInboxSyncService {
  private readonly logger = new Logger(CloudInboxSyncService.name);
  private readonly running = new Set<number>();

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly items: InboxItemsRepository,
    private readonly objects: BookFileObjectsRepository,
    private readonly bookFiles: BookFileSyncService,
    private readonly bucketMount: BucketMountService,
    private readonly moduleRef: ModuleRef,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider | null,
  ) {}

  private get provider(): StorageProvider | null {
    return this.settings.enabled ? this.storage : null;
  }

  isRunning(libraryId: number): boolean {
    return this.running.has(libraryId);
  }

  /** Returns null when cloud mode is off, so the caller runs its usual folder scan. */
  async syncLibrary(libraryId: number, hooks: LibrarySyncHooks = {}, user?: RequestUser): Promise<LibrarySyncTotals | null> {
    const provider = this.provider;
    if (!provider) return null;
    const totals: LibrarySyncTotals = { addedCount: 0, updatedCount: 0, missingCount: 0 };
    if (this.running.has(libraryId)) return totals;
    this.running.add(libraryId);

    const event = 'cloud_storage.inbox_sync';
    const startedAt = Date.now();
    const counts: Record<ItemOutcome, number> = { imported: 0, duplicate: 0, skipped: 0, failed: 0 };
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user?.id ?? 'system'} - inbox sync started`);
    try {
      const actor = user ?? (await this.systemUser());
      let seen = 0;
      for (const source of await this.sourcesFor(libraryId)) {
        let token: string | null = null;
        do {
          const page = await provider.list(source.prefix, token);
          const candidates = await this.pending(source, page.objects);
          counts.skipped += page.objects.length - candidates.length;
          seen += candidates.length;
          hooks.setTotal?.(seen);
          await mapWithConcurrency(candidates, this.settings.config.inboxConcurrency, async (object) => {
            const outcome = await this.importObject(provider, libraryId, object, actor, source.mode);
            counts[outcome] += 1;
            hooks.progress?.({ processed: 1, added: outcome === 'imported' ? 1 : 0 });
          });
          token = page.nextToken;
        } while (token);
      }
      totals.addedCount = counts.imported;
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} durationMs=${Date.now() - startedAt} importedCount=${counts.imported} duplicateCount=${counts.duplicate} skippedCount=${counts.skipped} failedCount=${counts.failed} - inbox sync completed`,
      );
      return totals;
    } catch (err) {
      const { errorClass, message } = errorFields(err);
      this.logger.error(
        `[${event}] [fail] libraryId=${libraryId} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${sanitizeLogValue(message)}" - inbox sync failed`,
      );
      throw err;
    } finally {
      this.running.delete(libraryId);
    }
  }

  private async sourcesFor(libraryId: number): Promise<SyncSource[]> {
    const sources: SyncSource[] = [{ prefix: inboxPrefix(this.settings.config.keyPrefix, libraryId), mode: 'inbox' }];
    for (const path of await this.objects.libraryFolderPathsFor(libraryId)) {
      const prefix = this.bucketMount.prefixForPath(path);
      if (prefix !== null && !sources.some((source) => source.prefix === prefix)) sources.push({ prefix, mode: 'linked' });
    }
    return sources;
  }

  /** Drops what a linked folder import has nothing to do with, in one query per listing page. */
  private async pending(source: SyncSource, objects: StoredObject[]): Promise<StoredObject[]> {
    if (source.mode === 'inbox') return objects;
    const keyPrefix = this.settings.config.keyPrefix;
    const books = objects.filter((object) => isImportableBookKey(object.key) && !isOwnKey(keyPrefix, object.key));
    const settled = await this.items.settledVersions(
      books.map((object) => object.key),
      MAX_ATTEMPTS,
    );
    return books.filter((object) => !settled.has(`${object.key} ${object.etag}`));
  }

  private async importObject(
    provider: StorageProvider,
    libraryId: number,
    object: StoredObject,
    user: RequestUser,
    mode: SyncSource['mode'],
  ): Promise<ItemOutcome> {
    const removeSource = async () => {
      if (mode === 'inbox') await provider.delete([object.key]);
    };
    const item = await this.items.claim(libraryId, object.key, object.etag, object.size);
    if (item.status === 'imported' || item.status === 'duplicate') {
      await removeSource();
      return 'skipped';
    }
    if (item.status === 'failed' && item.attempts >= MAX_ATTEMPTS) return 'skipped';

    const event = 'cloud_storage.inbox_import';
    const startedAt = Date.now();
    const workDir = join(this.settings.config.tmpDir, 'inbox', randomUUID());
    const filename = basename(object.key);
    await this.items.markProcessing(item.id);
    try {
      const localPath = join(workDir, filename);
      await mkdir(workDir, { recursive: true });
      await provider.downloadToFile(object.key, localPath);
      const { size } = await stat(localPath);
      const sha256 = await sha256OfFile(localPath);
      const existing = await this.objects.findBySha256(sha256, size);
      if (existing) {
        await this.items.finish(item.id, 'duplicate', { error: `Same bytes as book file ${existing.bookFileId}` });
        await removeSource();
        return 'duplicate';
      }

      const result = await this.uploadService().upload(libraryId, undefined, filename, createReadStream(localPath), user);
      const linked = mode === 'linked' && (await this.bookFiles.linkBookToObject(result.bookId, object, sha256));
      if (!linked) await this.bookFiles.uploadBookNow(result.bookId);
      await this.items.finish(item.id, 'imported', { bookId: result.bookId });
      await removeSource();
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} bookId=${result.bookId} durationMs=${Date.now() - startedAt} sizeBytes=${size} mode=${mode} linked=${linked} - inbox book imported`,
      );
      return 'imported';
    } catch (err) {
      const { errorClass, message } = errorFields(err);
      await this.items.finish(item.id, 'failed', { error: message.slice(0, 1000) });
      this.logger.warn(
        `[${event}] [fail] libraryId=${libraryId} key="${sanitizeLogValue(object.key)}" durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${sanitizeLogValue(message)}" - inbox import failed`,
      );
      return 'failed';
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  private uploadService(): UploadService {
    return this.moduleRef.get(UploadService, { strict: false });
  }

  private async systemUser(): Promise<RequestUser> {
    const id = await this.objects.firstActiveSuperuserId();
    const user = id ? await this.moduleRef.get(UserService, { strict: false }).findByIdWithPermissions(id) : null;
    if (!user) throw new Error('No active superuser to import inbox books as');
    return user;
  }
}
