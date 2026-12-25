import { Inject, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { UploadErrorCode } from '@bookorbit/types';
import { randomUUID } from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, rm } from 'fs/promises';
import { join } from 'path';

import type { RequestUser } from '../../common/types/request-user';
import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { UploadService } from '../upload/upload.service';
import { UserService } from '../user/user.service';
import { BookFileObjectsRepository } from './book-file-objects.repository';
import { CloudStorageSettings } from './cloud-storage.settings';
import { InboxItemsRepository } from './inbox-items.repository';
import { isImportableBookKey, libraryFolderKey } from './object-keys';
import { STORAGE_PROVIDER, type StorageProvider, type StoredObject } from './providers/storage-provider';
import { StorageFoldersRepository } from './storage-folders.repository';
import { StorageFoldersService } from './storage-folders.service';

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

type ItemOutcome = 'attached' | 'duplicate' | 'failed';

interface FoundFile {
  object: StoredObject;
  bookId: number;
  filename: string;
}

function errorFields(err: unknown): { errorClass: string; message: string } {
  return { errorClass: err instanceof Error ? err.name : 'Error', message: err instanceof Error ? err.message : String(err) };
}

function isDuplicateFile(err: unknown): boolean {
  const response = (err as { getResponse?: () => unknown })?.getResponse?.();
  return typeof response === 'object' && response !== null && (response as { errorCode?: unknown }).errorCode === UploadErrorCode.Duplicate;
}

/**
 * The cloud replacement for a folder scan: attaches files that someone copied straight into a book's
 * storage folder to that book, and leaves them where they are. Each object version is tracked in
 * cloud_inbox_items, so a refused file is not downloaded again on every scan.
 */
@Injectable()
export class CloudFolderScanService {
  private readonly logger = new Logger(CloudFolderScanService.name);
  private readonly running = new Set<number>();

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly items: InboxItemsRepository,
    private readonly objects: BookFileObjectsRepository,
    private readonly folders: StorageFoldersService,
    private readonly folderRepo: StorageFoldersRepository,
    private readonly moduleRef: ModuleRef,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider | null,
  ) {}

  /** Returns null when cloud mode is off, so the caller runs its usual folder scan. */
  async syncLibrary(libraryId: number, hooks: LibrarySyncHooks = {}): Promise<LibrarySyncTotals | null> {
    const provider = this.settings.enabled ? this.storage : null;
    if (!provider) return null;
    const totals: LibrarySyncTotals = { addedCount: 0, updatedCount: 0, missingCount: 0 };
    if (this.running.has(libraryId)) return totals;
    this.running.add(libraryId);

    const event = 'cloud_storage.folder_scan';
    const startedAt = Date.now();
    const counts = { listed: 0, unmatched: 0, attached: 0, duplicate: 0, failed: 0 };
    this.logger.log(`[${event}] [start] libraryId=${libraryId} - storage folder scan started`);
    try {
      const libraryFolder = await this.folders.ensureLibraryFolder(libraryId);
      if (libraryFolder === null) return totals;
      const prefix = libraryFolderKey(this.settings.config.baseFolder, libraryFolder);
      let actor: RequestUser | null = null;
      let seen = 0;
      let token: string | null = null;
      do {
        const page = await provider.list(prefix, token);
        const { files, unmatched } = await this.newFiles(libraryId, prefix, page.objects);
        counts.listed += page.objects.length;
        counts.unmatched += unmatched;
        seen += files.length;
        hooks.setTotal?.(seen);
        if (files.length > 0) {
          const user = (actor ??= await this.systemUser());
          await mapWithConcurrency(files, this.settings.config.scanConcurrency, async (file) => {
            const outcome = await this.attach(provider, libraryId, file, user);
            counts[outcome] += 1;
            hooks.progress?.({ processed: 1, added: outcome === 'attached' ? 1 : 0 });
          });
        }
        token = page.nextToken;
      } while (token);
      totals.addedCount = counts.attached;
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} durationMs=${Date.now() - startedAt} listedCount=${counts.listed} attachedCount=${counts.attached} duplicateCount=${counts.duplicate} unmatchedCount=${counts.unmatched} failedCount=${counts.failed} - storage folder scan completed`,
      );
      return totals;
    } catch (err) {
      const { errorClass, message } = errorFields(err);
      this.logger.error(
        `[${event}] [fail] libraryId=${libraryId} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${sanitizeLogValue(message)}" - storage folder scan failed`,
      );
      throw err;
    } finally {
      this.running.delete(libraryId);
    }
  }

  /** The book files of a listing page that no book has yet. Files outside every book folder count as unmatched. */
  private async newFiles(libraryId: number, prefix: string, objects: StoredObject[]): Promise<{ files: FoundFile[]; unmatched: number }> {
    const importable = objects.filter((object) => isImportableBookKey(object.key));
    const keys = importable.map((object) => object.key);
    const linked = await this.objects.linkedKeys(keys);
    const settled = await this.items.settledVersions(keys, MAX_ATTEMPTS);
    const candidates = importable
      .filter((object) => !linked.has(object.key) && !settled.has(`${object.key} ${object.etag}`))
      .map((object) => ({ object, segments: object.key.slice(prefix.length).split('/') }));
    const bookIds = await this.folderRepo.bookIdsByFolderName(libraryId, [...new Set(candidates.map(({ segments }) => segments[0]))]);

    const files: FoundFile[] = [];
    for (const { object, segments } of candidates) {
      const bookId = segments.length > 1 ? bookIds.get(segments[0]) : undefined;
      // "CD 1/01.mp3" becomes "CD 1 - 01.mp3", so tracks of different discs keep different names.
      if (bookId !== undefined) files.push({ object, bookId, filename: segments.slice(1).join(' - ') });
    }
    return { files, unmatched: candidates.length - files.length };
  }

  private async attach(provider: StorageProvider, libraryId: number, file: FoundFile, user: RequestUser): Promise<ItemOutcome> {
    const { object, bookId, filename } = file;
    const event = 'cloud_storage.attach_found_file';
    const startedAt = Date.now();
    const workDir = join(this.settings.config.tmpDir, 'scan', randomUUID());
    const item = await this.items.claim(libraryId, object.key, object.etag, object.size);
    await this.items.markProcessing(item.id);
    try {
      const localPath = join(workDir, 'file');
      await mkdir(workDir, { recursive: true });
      await provider.downloadToFile(object.key, localPath);
      await this.uploadService().addFileToBook(bookId, filename, createReadStream(localPath), user, object);
      await this.items.finish(item.id, 'imported', { bookId });
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} bookId=${bookId} durationMs=${Date.now() - startedAt} sizeBytes=${object.size} - file attached`,
      );
      return 'attached';
    } catch (err) {
      const { errorClass, message } = errorFields(err);
      const outcome = isDuplicateFile(err) ? 'duplicate' : 'failed';
      await this.items.finish(item.id, outcome, { bookId, error: message.slice(0, 1000) });
      this.logger.warn(
        `[${event}] [fail] libraryId=${libraryId} bookId=${bookId} key="${sanitizeLogValue(object.key)}" durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${sanitizeLogValue(message)}" - file not attached`,
      );
      return outcome;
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
    if (!user) throw new Error('No active superuser to attach found files as');
    return user;
  }
}
