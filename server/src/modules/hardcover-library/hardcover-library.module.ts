import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { BookMetadataLockModule } from '../book-metadata-lock/book-metadata-lock.module';
import { BookModule } from '../book/book.module';
import { CloudStorageModule } from '../cloud-storage/cloud-storage.module';
import { HardcoverModule } from '../hardcover/hardcover.module';
import { IrcDownloadModule } from '../irc-download/irc-download.module';
import { LibraryModule } from '../library/library.module';
import { HardcoverLibraryApi } from './hardcover-library.api';
import { HardcoverLibraryController } from './hardcover-library.controller';
import { HardcoverLibraryIrcService } from './hardcover-library-irc.service';
import { HardcoverLibraryJobs } from './hardcover-library-jobs';
import { HardcoverLibraryLifecycleListener } from './hardcover-library-lifecycle.listener';
import { HardcoverLibraryMatchService } from './hardcover-library-match.service';
import { HardcoverLibraryProgressService } from './hardcover-library-progress.service';
import { HardcoverLibrarySchedulerService } from './hardcover-library-scheduler.service';
import { HardcoverLibraryRepository } from './hardcover-library.repository';
import { HardcoverLibraryService } from './hardcover-library.service';
import { HardcoverLibrarySyncService } from './hardcover-library-sync.service';
import { LibraryAppLinksRepository } from './library-app-links.repository';
import { scurryConfig } from './scurry.config';

/**
 * Fork feature: a library that mirrors a Hardcover account (its lists and shelves), whose books
 * are matched to files in the bucket later. See docs/HARDCOVER_LIBRARY.md.
 */
@Module({
  imports: [
    BookModule,
    BookMetadataLockModule,
    LibraryModule,
    CloudStorageModule,
    HardcoverModule,
    IrcDownloadModule,
    ConfigModule.forFeature(scurryConfig),
  ],
  controllers: [HardcoverLibraryController],
  providers: [
    HardcoverLibraryApi,
    HardcoverLibraryRepository,
    HardcoverLibraryJobs,
    HardcoverLibrarySyncService,
    HardcoverLibraryMatchService,
    LibraryAppLinksRepository,
    HardcoverLibraryProgressService,
    HardcoverLibraryService,
    HardcoverLibraryIrcService,
    HardcoverLibrarySchedulerService,
    HardcoverLibraryLifecycleListener,
  ],
})
export class HardcoverLibraryModule {}
