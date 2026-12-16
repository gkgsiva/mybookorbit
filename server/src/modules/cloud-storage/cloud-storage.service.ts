import { Injectable } from '@nestjs/common';

import { BookFileObjectsRepository } from './book-file-objects.repository';
import { CloudStorageSettings } from './cloud-storage.settings';
import { CloudSyncService } from './cloud-sync.service';
import { CloudStorageStatusDto } from './dto/cloud-storage-status.dto';
import { InboxItemsRepository } from './inbox-items.repository';
import { LocalCacheService } from './local-cache.service';

@Injectable()
export class CloudStorageService {
  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly objects: BookFileObjectsRepository,
    private readonly inbox: InboxItemsRepository,
    private readonly cache: LocalCacheService,
    private readonly sync: CloudSyncService,
  ) {}

  async status(): Promise<CloudStorageStatusDto> {
    const { config } = this.settings;
    const base = {
      enabled: this.settings.enabled,
      driver: config.driver,
      bucket: config.driver === 's3' ? config.s3.bucket : null,
      keyPrefix: config.keyPrefix,
      cacheBytes: this.cache.totalBytes(),
      cacheMaxBytes: config.cacheMaxBytes,
    };
    if (!this.settings.enabled) return { ...base, storedFiles: 0, storedBytes: 0, filesWithoutObject: 0, inbox: {} };
    const [stored, filesWithoutObject, inbox] = await Promise.all([
      this.objects.countObjects(),
      this.objects.countFilesWithoutObject(),
      this.inbox.countsByStatus(),
    ]);
    return { ...base, storedFiles: stored.count, storedBytes: stored.bytes, filesWithoutObject, inbox };
  }

  async flush(): Promise<CloudStorageStatusDto> {
    if (this.settings.enabled) await this.sync.runPass();
    return this.status();
  }
}
