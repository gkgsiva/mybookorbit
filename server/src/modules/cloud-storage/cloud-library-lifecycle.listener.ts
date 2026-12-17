import { Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import { LibraryLifecycleService, type LibraryLifecycleFollowUp, type LibraryLifecycleListener } from '../library/library-lifecycle.service';
import { BookFileSyncService } from './book-file-sync.service';
import { CloudStorageSettings } from './cloud-storage.settings';

/**
 * Deleting a library deletes its book file rows, which leaves their object rows behind. Without this
 * they would wait for the periodic sweep, and until then their bucket files would look taken.
 */
@Injectable()
export class CloudLibraryLifecycleListener implements LibraryLifecycleListener, OnModuleInit {
  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly bookFiles: BookFileSyncService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.moduleRef.get(LibraryLifecycleService, { strict: false }).register(this);
  }

  prepareLibraryDelete(): Promise<LibraryLifecycleFollowUp | void> {
    if (!this.settings.enabled) return Promise.resolve();
    return Promise.resolve(() => this.bookFiles.sweepOrphans().then(() => undefined));
  }

  prepareFoldersRemove(): Promise<LibraryLifecycleFollowUp | void> {
    return this.prepareLibraryDelete();
  }
}
