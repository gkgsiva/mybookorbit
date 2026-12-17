import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { ircDownloadConfig } from './irc-download.config';
import { IrcDownloadService } from './irc-download.service';

/** Fork feature: downloads books from IRC book channels for other features to attach to books. */
@Module({
  imports: [ConfigModule.forFeature(ircDownloadConfig)],
  providers: [IrcDownloadService],
  exports: [IrcDownloadService],
})
export class IrcDownloadModule {}
