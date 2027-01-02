import { Inject, Injectable } from '@nestjs/common';

import { BookFileStore } from './book-file-store';
import { CloudStorageSettings } from './cloud-storage.settings';
import { STORAGE_PROVIDER, type StorageProvider } from './providers/storage-provider';

export type { BucketObject } from './book-file-store';

/**
 * Book files elsewhere in the bucket: the old library's, or another app's.
 * Files in BookOrbit's own folder are left out, because each already belongs to a book.
 */
@Injectable()
export class BucketFilesService extends BookFileStore {
  protected readonly storeName = 'bucket';
  protected readonly unavailable = 'Cloud storage is not enabled on this server';

  constructor(settings: CloudStorageSettings, @Inject(STORAGE_PROVIDER) storage: StorageProvider | null) {
    super(settings, storage);
  }

  enabled(): boolean {
    return this.settings.enabled && this.storage !== null;
  }

  protected override ownFolder(): string {
    return this.settings.config.baseFolder;
  }
}
