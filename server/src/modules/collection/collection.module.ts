import { Module } from '@nestjs/common';

import { BookModule } from '../book/book.module';
import { LibraryModule } from '../library/library.module';
import { AchievementModule } from '../achievement/achievement.module';
import { AppSettingsModule } from '../app-settings/app-settings.module';
import { MetadataFetchModule } from '../metadata-fetch/metadata-fetch.module';
import { NotificationModule } from '../notification/notification.module';
import { UserModule } from '../user/user.module';
import { CollectionController } from './collection.controller';
import { CollectionFollowingService } from './collection-following.service';
import { CollectionRepository } from './collection.repository';
import { CollectionService } from './collection.service';
import { FollowedBooksNotifier } from './followed-books-notifier.service';

@Module({
  imports: [BookModule, LibraryModule, AchievementModule, AppSettingsModule, MetadataFetchModule, NotificationModule, UserModule],
  controllers: [CollectionController],
  providers: [CollectionService, CollectionRepository, CollectionFollowingService, FollowedBooksNotifier],
  exports: [CollectionService],
})
export class CollectionModule {}
