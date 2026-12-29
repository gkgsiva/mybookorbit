import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { registerCloudHooks } from '../../common/cloud-hooks';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AppDataMirrorService } from './app-data-mirror.service';
import { BookFileSyncService } from './book-file-sync.service';
import { CloudFileResponder } from './cloud-file-responder.service';
import { CloudFolderScanService } from './cloud-folder-scan.service';
import { CloudStorageSettings } from './cloud-storage.settings';
import { librariesPrefix } from './object-keys';
import { StorageFoldersService } from './storage-folders.service';

/** Plugs this module into the upstream seams in common/cloud-hooks.ts when cloud mode is on. */
@Injectable()
export class CloudHooksRegistrar implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CloudHooksRegistrar.name);

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly bookFiles: BookFileSyncService,
    private readonly folders: StorageFoldersService,
    private readonly responder: CloudFileResponder,
    private readonly appData: AppDataMirrorService,
    private readonly scan: CloudFolderScanService,
  ) {}

  onModuleInit(): void {
    if (!this.settings.enabled) return;
    registerCloudHooks({
      enabled: () => true,
      describeBookFile: (id) => this.bookFiles.describe(id),
      respondWithBookFile: (reply, file, headers) => this.responder.respond(reply, file, headers),
      hydrateAppDataDir: (dir) => this.appData.hydrateDir(dir),
      hydrateAppDataFile: (path, dir) => this.appData.hydrateFile(path, dir),
      ensureBookFileLocal: (id) => this.bookFiles.ensureLocal(id),
      uploadChangedBookFiles: (bookId) => this.bookFiles.uploadAfterLocalChange(bookId),
      librariesFolder: () => librariesPrefix(this.settings.config.baseFolder),
      newLibraryPath: (name) => this.folders.newLibraryPath(name),
      libraryCreated: (id) => this.retriedLater('library', id, () => this.folders.ensureLibraryFolder(id)),
      bookCreated: (id) => this.retriedLater('book', id, () => this.folders.ensureBookFolder(id)),
      bookFolderName: async (id) => (await this.folders.ensureBookFolder(id))?.folderName ?? null,
      storeNewBookFile: async (id, folder, path, object) => {
        const stored = await this.bookFiles.storeNewFile(id, folder, path, object);
        return stored && { link: () => this.bookFiles.linkNewFile(stored), discard: () => this.bookFiles.discardNewFile(stored) };
      },
      storeUploadedBook: async (id, naming) => {
        await this.bookFiles.uploadBookNow(id, naming);
      },
      ensureBookLocal: (id) => this.bookFiles.ensureBookLocal(id, { includeAudio: true }),
      booksRearranged: async (ids) => {
        await this.bookFiles.placeBooks(ids);
        this.bookFiles.sweepSoon();
      },
      bookFilesRemoved: () => this.bookFiles.sweepSoon(),
      syncLibrary: (libraryId, progress) => this.scan.syncLibrary(libraryId, progress),
    });
  }

  /** The library or book is already saved, so a folder that cannot be recorded now is left to the sync loop. */
  private async retriedLater(kind: 'library' | 'book', id: number, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (err) {
      this.logger.warn(
        `[cloud_storage.new_folder] [fail] kind=${kind} id=${id} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - folder left to the sync loop`,
      );
    }
  }

  onModuleDestroy(): void {
    registerCloudHooks(null);
  }
}
