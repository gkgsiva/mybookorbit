import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';

import {
  Permission,
  type BookSources,
  type BooksWithoutFilePage,
  type BucketCopyStatus,
  type BucketFile,
  type BucketFileSuggestion,
  type BucketFolderPage,
  type BucketMatchRun,
  type IrcJobView,
} from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { BucketFilesService } from '../cloud-storage/bucket-files.service';
import { ServerFilesService } from '../cloud-storage/server-files.service';
import { ircDownloadConfig } from '../irc-download/irc-download.config';
import { BookIrcService } from './book-irc.service';
import { BucketMatchService } from './bucket-match.service';
import {
  BookFileStoreDto,
  BooksWithoutFileDto,
  BrowseBucketDto,
  CopyBucketFileDto,
  IrcDownloadDto,
  IrcSearchDto,
  SearchBucketDto,
} from './dto/book-sources.dto';
import { MamSwitch } from './mam-switch.service';
import { scurryConfig } from './scurry.config';

/** For people who manage libraries only: the bucket can hold other apps' files, and IRC runs from this server. */
@Controller('book-sources')
@RequirePermission(Permission.ManageLibraries)
export class BookSourcesController {
  constructor(
    private readonly bucketFiles: BucketFilesService,
    private readonly serverFiles: ServerFilesService,
    private readonly matches: BucketMatchService,
    private readonly irc: BookIrcService,
    private readonly mamSwitch: MamSwitch,
    @Inject(ircDownloadConfig.KEY) private readonly ircConfig: ConfigType<typeof ircDownloadConfig>,
    @Inject(scurryConfig.KEY) private readonly scurry: ConfigType<typeof scurryConfig>,
  ) {}

  @Get()
  async sources(): Promise<BookSources> {
    return {
      bucketEnabled: this.bucketFiles.enabled(),
      serverEnabled: this.serverFiles.enabled(),
      ircEnabled: this.ircConfig.enabled,
      mamEnabled: await this.mamSwitch.enabled(),
      scurryUrl: this.scurry.url,
    };
  }

  @Get('bucket/folder')
  browse(@Query() dto: BrowseBucketDto): Promise<BucketFolderPage> {
    return this.matches.browse(dto.prefix, dto.store);
  }

  @Get('bucket/search')
  search(@Query() dto: SearchBucketDto): Promise<BucketFile[]> {
    return this.matches.search(dto.q, dto.store);
  }

  @Get('libraries/:libraryId/books')
  booksWithoutFile(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Query() dto: BooksWithoutFileDto,
    @CurrentUser() user: RequestUser,
  ): Promise<BooksWithoutFilePage> {
    return this.matches.booksWithoutFile(libraryId, dto, user);
  }

  @Post('libraries/:libraryId/match')
  @HttpCode(HttpStatus.ACCEPTED)
  matchLibrary(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser): Promise<BucketMatchRun> {
    return this.matches.matchLibrary(libraryId, user);
  }

  @Get('libraries/:libraryId/match')
  matchStatus(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser): Promise<BucketMatchRun> {
    return this.matches.matchStatus(libraryId, user);
  }

  @Get('books/:bookId/suggestions')
  suggestions(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Query() dto: BookFileStoreDto,
    @CurrentUser() user: RequestUser,
  ): Promise<BucketFileSuggestion[]> {
    return this.matches.suggestions(bookId, user, dto.store);
  }

  @Post('books/:bookId/bucket-file')
  @HttpCode(HttpStatus.ACCEPTED)
  copyFile(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Body() dto: CopyBucketFileDto,
    @CurrentUser() user: RequestUser,
  ): Promise<BucketCopyStatus> {
    return this.matches.copyToBook(bookId, dto.key, user, dto.store);
  }

  @Get('books/:bookId/bucket-file')
  copyStatus(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser): Promise<BucketCopyStatus> {
    return this.matches.copyStatus(bookId, user);
  }

  @Post('books/:bookId/irc-search')
  @HttpCode(HttpStatus.ACCEPTED)
  ircSearch(@Param('bookId', ParseIntPipe) bookId: number, @Body() dto: IrcSearchDto, @CurrentUser() user: RequestUser): Promise<IrcJobView> {
    return this.irc.search(bookId, dto.query, user);
  }

  @Post('books/:bookId/irc-download')
  @HttpCode(HttpStatus.ACCEPTED)
  ircDownload(@Param('bookId', ParseIntPipe) bookId: number, @Body() dto: IrcDownloadDto, @CurrentUser() user: RequestUser): Promise<IrcJobView> {
    return this.irc.download(bookId, dto.searchJobId, dto.index, user);
  }

  @Get('books/:bookId/irc-jobs/:jobId')
  ircJob(@Param('bookId', ParseIntPipe) bookId: number, @Param('jobId') jobId: string, @CurrentUser() user: RequestUser): Promise<IrcJobView> {
    return this.irc.job(bookId, jobId, user);
  }
}
