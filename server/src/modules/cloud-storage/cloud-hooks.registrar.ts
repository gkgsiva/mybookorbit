import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { registerCloudHooks } from '../../common/cloud-hooks';
import { AppDataMirrorService } from './app-data-mirror.service';
import { BookFileSyncService } from './book-file-sync.service';
import { CloudFileResponder } from './cloud-file-responder.service';
import { CloudInboxSyncService } from './cloud-inbox-sync.service';
import { CloudStorageSettings } from './cloud-storage.settings';

/** Plugs this module into the upstream seams in common/cloud-hooks.ts when cloud mode is on. */
@Injectable()
export class CloudHooksRegistrar implements OnModuleInit, OnModuleDestroy {
  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly bookFiles: BookFileSyncService,
    private readonly responder: CloudFileResponder,
    private readonly appData: AppDataMirrorService,
    private readonly inbox: CloudInboxSyncService,
  ) {}

  onModuleInit(): void {
    if (!this.settings.enabled) return;
    registerCloudHooks({
      enabled: () => true,
      describeBookFile: (id) => this.bookFiles.describe(id),
      respondWithBookFile: (reply, file, headers) => this.responder.respond(reply, file, headers),
      hydrateAppDataDir: (dir) => this.appData.hydrateDir(dir),
      ensureBookFileLocal: (id) => this.bookFiles.ensureLocal(id),
      uploadChangedBookFiles: (bookId) => this.bookFiles.uploadAfterLocalChange(bookId),
      syncLibrary: (libraryId, progress) => this.inbox.syncLibrary(libraryId, progress),
    });
  }

  onModuleDestroy(): void {
    registerCloudHooks(null);
  }
}
