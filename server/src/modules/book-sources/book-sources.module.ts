import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { CommonModule } from '../../common/common.module';
import { AppSettingsModule } from '../app-settings/app-settings.module';
import { BookModule } from '../book/book.module';
import { CloudStorageModule } from '../cloud-storage/cloud-storage.module';
import { ircDownloadConfig } from '../irc-download/irc-download.config';
import { IrcDownloadModule } from '../irc-download/irc-download.module';
import { LibraryModule } from '../library/library.module';
import { NotificationModule } from '../notification/notification.module';
import { BookIrcService } from './book-irc.service';
import { BookSourcesAccess } from './book-sources-access.service';
import { BookSourcesController } from './book-sources.controller';
import { BookSourcesRepository } from './book-sources.repository';
import { AutoMatchController } from './auto-match.controller';
import { AutoMatchRepository } from './auto-match.repository';
import { AutoMatchService } from './auto-match.service';
import { BucketBookCreator } from './bucket-book-creator.service';
import { BucketBookMatcher } from './bucket-book-matcher.service';
import { BucketBooksController } from './bucket-books.controller';
import { BucketBooksRepository } from './bucket-books.repository';
import { BucketBooksService } from './bucket-books.service';
import { BucketCopyQueue } from './bucket-copy-queue.service';
import { BucketMatchService } from './bucket-match.service';
import { BucketScanService } from './bucket-scan.service';
import { MamController } from './mam.controller';
import { MamDownloadNotifier } from './mam-download-notifier.service';
import { MamDownloadsRepository } from './mam-downloads.repository';
import { MamDownloadsService } from './mam-downloads.service';
import { MamSearchService } from './mam-search.service';
import { MamSettingsController } from './mam-settings.controller';
import { MamSwitch } from './mam-switch.service';
import { scurryConfig } from './scurry.config';

/** Fork feature: ways to get a file for a book (elsewhere in the bucket, IRC, MyAnonamouse, scurry). See docs/GET_BOOK_FILES.md. */
@Module({
  imports: [
    ConfigModule.forFeature(ircDownloadConfig),
    ConfigModule.forFeature(scurryConfig),
    CommonModule,
    AppSettingsModule,
    BookModule,
    LibraryModule,
    CloudStorageModule,
    IrcDownloadModule,
    NotificationModule,
  ],
  controllers: [BookSourcesController, AutoMatchController, BucketBooksController, MamController, MamSettingsController],
  providers: [
    BookSourcesRepository,
    BookSourcesAccess,
    BucketBooksRepository,
    BucketCopyQueue,
    BucketMatchService,
    AutoMatchRepository,
    AutoMatchService,
    BookIrcService,
    BucketScanService,
    BucketBookMatcher,
    BucketBookCreator,
    BucketBooksService,
    MamDownloadNotifier,
    MamDownloadsRepository,
    MamDownloadsService,
    MamSearchService,
    MamSwitch,
  ],
})
export class BookSourcesModule {}
