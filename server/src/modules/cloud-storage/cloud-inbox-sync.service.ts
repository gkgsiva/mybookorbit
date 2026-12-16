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
import { inboxPrefix } from './object-keys';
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

function errorFields(err: unknown): { errorClass: string; message: string } {
  return { errorClass: err instanceof Error ? err.name : 'Error', message: err instanceof Error ? err.message : String(err) };
}

/**
 * The cloud replacement for a folder scan: imports every book waiting under inbox/<libraryId>/ in
 * the bucket through BookOrbit's normal upload pipeline (naming patterns, metadata, covers), then
 * removes it from the inbox. Each object version is tracked in cloud_inbox_items, so a restarted
 * dyno picks up where it stopped and never imports the same bytes twice.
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
      const prefix = inboxPrefix(this.settings.config.keyPrefix, libraryId);
      let seen = 0;
      let token: string | null = null;
      do {
        const page = await provider.list(prefix, token);
        seen += page.objects.length;
        hooks.setTotal?.(seen);
        await mapWithConcurrency(page.objects, this.settings.config.inboxConcurrency, async (object) => {
          const outcome = await this.importObject(provider, libraryId, object, actor);
          counts[outcome] += 1;
          hooks.progress?.({ processed: 1, added: outcome === 'imported' ? 1 : 0 });
        });
        token = page.nextToken;
      } while (token);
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

  private async importObject(provider: StorageProvider, libraryId: number, object: StoredObject, user: RequestUser): Promise<ItemOutcome> {
    const item = await this.items.claim(libraryId, object.key, object.etag, object.size);
    if (item.status === 'imported' || item.status === 'duplicate') {
      await provider.delete([object.key]);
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
      const existing = await this.objects.findBySha256(await sha256OfFile(localPath), size);
      if (existing) {
        await this.items.finish(item.id, 'duplicate', { error: `Same bytes as book file ${existing.bookFileId}` });
        await provider.delete([object.key]);
        return 'duplicate';
      }

      const result = await this.uploadService().upload(libraryId, undefined, filename, createReadStream(localPath), user);
      await this.bookFiles.uploadBookNow(result.bookId);
      await this.items.finish(item.id, 'imported', { bookId: result.bookId });
      await provider.delete([object.key]);
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} bookId=${result.bookId} durationMs=${Date.now() - startedAt} sizeBytes=${size} - inbox book imported`,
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
