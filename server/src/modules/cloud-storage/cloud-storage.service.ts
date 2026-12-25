import type { CloudBookFolder } from '@bookorbit/types';
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';

import { BookFileObjectsRepository } from './book-file-objects.repository';
import { CloudStorageSettings } from './cloud-storage.settings';
import { CloudSyncService } from './cloud-sync.service';
import { CloudStorageStatusDto } from './dto/cloud-storage-status.dto';
import { InboxItemsRepository } from './inbox-items.repository';
import { LocalCacheService } from './local-cache.service';
import { StorageFoldersRepository } from './storage-folders.repository';
import { StorageFoldersService } from './storage-folders.service';

@Injectable()
export class CloudStorageService {
  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly objects: BookFileObjectsRepository,
    private readonly scanItems: InboxItemsRepository,
    private readonly cache: LocalCacheService,
    private readonly sync: CloudSyncService,
    private readonly folders: StorageFoldersService,
    private readonly folderRepo: StorageFoldersRepository,
    private readonly moduleRef: ModuleRef,
  ) {}

  async status(): Promise<CloudStorageStatusDto> {
    const { config } = this.settings;
    const base = {
      enabled: this.settings.enabled,
      driver: config.driver,
      bucket: config.driver === 's3' ? config.s3.bucket : null,
      baseFolder: config.baseFolder,
      cacheBytes: this.cache.totalBytes(),
      cacheMaxBytes: config.cacheMaxBytes,
    };
    if (!this.settings.enabled) return { ...base, storedFiles: 0, storedBytes: 0, filesWithoutObject: 0, scannedFiles: {} };
    const [stored, filesWithoutObject, scannedFiles] = await Promise.all([
      this.objects.countObjects(),
      this.objects.countFilesWithoutObject(),
      this.scanItems.countsByStatus(),
    ]);
    return { ...base, storedFiles: stored.count, storedBytes: stored.bytes, filesWithoutObject, scannedFiles };
  }

  async bookFolder(bookId: number, user: RequestUser): Promise<CloudBookFolder> {
    await this.moduleRef.get(BookService, { strict: false }).verifyBookAccess(bookId, user);
    const folder = this.settings.enabled ? await this.folderRepo.findBookFolder(bookId) : null;
    return { path: folder && this.folders.keyOf(folder) };
  }

  async flush(): Promise<CloudStorageStatusDto> {
    if (this.settings.enabled) await this.sync.runPass();
    return this.status();
  }
}
