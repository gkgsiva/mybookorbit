import { Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import {
  LibraryLifecycleService,
  type DeletedLibrary,
  type LibraryLifecycleFollowUp,
  type LibraryLifecycleListener,
} from '../library/library-lifecycle.service';
import { BookFileSyncService } from './book-file-sync.service';
import { CloudStorageSettings } from './cloud-storage.settings';
import { StorageFoldersRepository } from './storage-folders.repository';

/**
 * Deleting a library deletes its rows but not its files in object storage. Whether those go too is
 * recorded before the delete, so a sweep that runs at any moment after it makes the same choice.
 */
@Injectable()
export class CloudLibraryLifecycleListener implements LibraryLifecycleListener, OnModuleInit {
  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly bookFiles: BookFileSyncService,
    private readonly folders: StorageFoldersRepository,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.moduleRef.get(LibraryLifecycleService, { strict: false }).register(this);
  }

  async prepareLibraryDelete(library: DeletedLibrary): Promise<LibraryLifecycleFollowUp | void> {
    if (!this.settings.enabled) return;
    await this.folders.setDeleteFiles(library.id, library.deleteFiles ?? false);
    return () => {
      this.bookFiles.sweepSoon();
      return Promise.resolve();
    };
  }
}
