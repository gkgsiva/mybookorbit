import { Module } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { AppDataMirrorService } from './app-data-mirror.service';
import { BookFileObjectsRepository } from './book-file-objects.repository';
import { BookFileSyncService } from './book-file-sync.service';
import { BucketFilesService } from './bucket-files.service';
import { CloudFileResponder } from './cloud-file-responder.service';
import { CloudHooksRegistrar } from './cloud-hooks.registrar';
import { CloudHydrationInterceptor } from './cloud-hydration.interceptor';
import { CloudFolderScanService } from './cloud-folder-scan.service';
import { CloudLibraryLifecycleListener } from './cloud-library-lifecycle.listener';
import { cloudStorageConfig } from './cloud-storage.config';
import { CloudStorageController } from './cloud-storage.controller';
import { CloudStorageService } from './cloud-storage.service';
import { CloudStorageSettings } from './cloud-storage.settings';
import { CloudSyncService } from './cloud-sync.service';
import { HelperMailbox } from './helper-mailbox.service';
import { InboxItemsRepository } from './inbox-items.repository';
import { LocalCacheService } from './local-cache.service';
import { FilesystemStorageProvider } from './providers/filesystem-storage.provider';
import { S3StorageProvider } from './providers/s3-storage.provider';
import { STORAGE_PROVIDER, type StorageProvider } from './providers/storage-provider';
import { serverFilesConfig } from './server-files.config';
import { createServerFilesStore, SERVER_FILES_STORE, ServerFilesService } from './server-files.service';
import { StorageFoldersRepository } from './storage-folders.repository';
import { StorageFoldersService } from './storage-folders.service';

/**
 * Cloud mode (STORAGE_DRIVER=s3): book files and app data live in object storage, local disk is a
 * cache. Upstream code reaches it only through common/cloud-hooks.ts and the hydration interceptor;
 * with STORAGE_DRIVER unset every service here is a no-op.
 */
@Module({
  imports: [ConfigModule.forFeature(cloudStorageConfig), ConfigModule.forFeature(serverFilesConfig)],
  controllers: [CloudStorageController],
  providers: [
    {
      provide: STORAGE_PROVIDER,
      inject: [cloudStorageConfig.KEY],
      useFactory: (config: ConfigType<typeof cloudStorageConfig>): StorageProvider | null => {
        if (config.driver === 's3') return new S3StorageProvider(config.s3);
        if (config.driver === 'filesystem') return new FilesystemStorageProvider(config.filesystemRoot);
        return null;
      },
    },
    {
      provide: SERVER_FILES_STORE,
      inject: [serverFilesConfig.KEY],
      useFactory: (config: ConfigType<typeof serverFilesConfig>): StorageProvider | null => createServerFilesStore(config.server),
    },
    { provide: APP_INTERCEPTOR, useClass: CloudHydrationInterceptor },
    CloudStorageSettings,
    LocalCacheService,
    BookFileObjectsRepository,
    InboxItemsRepository,
    BookFileSyncService,
    AppDataMirrorService,
    StorageFoldersRepository,
    StorageFoldersService,
    BucketFilesService,
    ServerFilesService,
    HelperMailbox,
    CloudFileResponder,
    CloudFolderScanService,
    CloudSyncService,
    CloudStorageService,
    CloudHooksRegistrar,
    CloudLibraryLifecycleListener,
  ],
  exports: [BucketFilesService, ServerFilesService, HelperMailbox],
})
export class CloudStorageModule {}
