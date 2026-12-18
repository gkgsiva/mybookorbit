import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';

import {
  Permission,
  type HardcoverBucketFile,
  type HardcoverFolderFilesPage,
  type HardcoverLibraryJobStatus,
  type HardcoverLibrarySummary,
  type HardcoverMatchedPage,
  type HardcoverNextBook,
  type HardcoverSeriesCandidate,
  type HardcoverSeriesLinkFilter,
  type HardcoverSeriesLinkPage,
  type HardcoverSeriesPage,
  type HardcoverStatusSyncState,
  type HardcoverUnmatchedPage,
  type IrcJobView,
} from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { OptionalIntQueryPipe } from '../../common/pipes/optional-int-query.pipe';
import type { RequestUser } from '../../common/types/request-user';
import {
  CreateHardcoverLibraryDto,
  FolderCollectionDto,
  HardcoverAutoMatchDto,
  HardcoverMatchDto,
  HardcoverStatusSyncDto,
  HardcoverUnmatchDto,
  IrcDownloadDto,
  IrcSearchDto,
  UpdateHardcoverLibraryDto,
  UpdateHardcoverSeriesLinkDto,
} from './dto/hardcover-library.dto';
import { HardcoverLibraryIrcService } from './hardcover-library-irc.service';
import { HardcoverLibraryService } from './hardcover-library.service';

const MAX_PAGE_SIZE = 100;

const SERIES_LINK_FILTERS: HardcoverSeriesLinkFilter[] = ['all', 'gaps', 'filling', 'unlinked', 'ignored'];

@Controller('hardcover-libraries')
@RequirePermission(Permission.ManageLibraries)
export class HardcoverLibraryController {
  constructor(
    private readonly service: HardcoverLibraryService,
    private readonly irc: HardcoverLibraryIrcService,
  ) {}

  @Get()
  libraryIds(@CurrentUser() user: RequestUser): Promise<number[]> {
    return this.service.libraryIds(user);
  }

  /** Folders of the bucket, one level at a time, to pick the folder a library's books are matched from. */
  @Get('bucket-folders')
  bucketFolders(@Query('prefix') prefix: string | undefined): Promise<string[]> {
    return this.service.bucketFolders(prefix);
  }

  @Post()
  create(@Body() dto: CreateHardcoverLibraryDto, @CurrentUser() user: RequestUser): Promise<HardcoverLibrarySummary> {
    return this.service.create(dto, user);
  }

  @Get(':libraryId')
  summary(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser): Promise<HardcoverLibrarySummary> {
    return this.service.summary(libraryId, user);
  }

  @Patch(':libraryId')
  update(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Body() dto: UpdateHardcoverLibraryDto,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverLibrarySummary> {
    return this.service.update(libraryId, dto, user);
  }

  @Post(':libraryId/sync')
  @HttpCode(HttpStatus.ACCEPTED)
  sync(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser): Promise<HardcoverLibraryJobStatus> {
    return this.service.startSyncFor(libraryId, user);
  }

  @Get(':libraryId/unmatched')
  unmatched(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Query('page', new OptionalIntQueryPipe(1)) page: number,
    @Query('size', new OptionalIntQueryPipe(25)) size: number,
    @Query('q') q: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverUnmatchedPage> {
    return this.service.unmatched(libraryId, Math.max(1, page), Math.min(Math.max(1, size), MAX_PAGE_SIZE), q, user);
  }

  @Get(':libraryId/matched')
  matched(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Query('page', new OptionalIntQueryPipe(1)) page: number,
    @Query('size', new OptionalIntQueryPipe(25)) size: number,
    @Query('q') q: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverMatchedPage> {
    return this.service.matched(libraryId, Math.max(1, page), Math.min(Math.max(1, size), MAX_PAGE_SIZE), q, user);
  }

  /** Every book file of one bucket folder, to pick files for a collection. */
  @Get(':libraryId/folder-files')
  folderFiles(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Query('prefix') prefix: string | undefined,
    @Query('direct') direct: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverFolderFilesPage> {
    return this.service.folderFiles(libraryId, prefix, direct === 'true', user);
  }

  @Get(':libraryId/files')
  searchFiles(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Query('q') q: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverBucketFile[]> {
    return this.service.searchFiles(libraryId, q ?? '', user);
  }

  @Post(':libraryId/match')
  @HttpCode(HttpStatus.ACCEPTED)
  match(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Body() dto: HardcoverMatchDto,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverLibraryJobStatus> {
    return this.service.match(libraryId, dto.bookId, dto.objectKey, dto.replace ?? false, user);
  }

  @Post(':libraryId/auto-match')
  @HttpCode(HttpStatus.ACCEPTED)
  autoMatch(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Body() dto: HardcoverAutoMatchDto,
    @CurrentUser() user: RequestUser,
  ): Promise<{ queued: number }> {
    return this.service.autoMatch(libraryId, dto.minScore, user);
  }

  @Post(':libraryId/unmatch')
  @HttpCode(HttpStatus.OK)
  unmatch(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Body() dto: HardcoverUnmatchDto,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverLibrarySummary> {
    return this.service.unmatch(libraryId, dto.bookId, user);
  }

  @Post(':libraryId/folder-collection')
  @HttpCode(HttpStatus.ACCEPTED)
  folderCollection(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Body() dto: FolderCollectionDto,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverLibraryJobStatus> {
    return this.service.folderCollection(libraryId, dto, user);
  }

  @Get(':libraryId/series')
  series(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Query('page', new OptionalIntQueryPipe(1)) page: number,
    @Query('size', new OptionalIntQueryPipe(20)) size: number,
    @Query('q') q: string | undefined,
    @Query('gaps') gaps: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverSeriesPage> {
    return this.service.series(libraryId, Math.max(1, page), Math.min(Math.max(1, size), MAX_PAGE_SIZE), q, gaps === 'true', user);
  }

  @Get(':libraryId/series-links')
  seriesLinks(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Query('page', new OptionalIntQueryPipe(1)) page: number,
    @Query('size', new OptionalIntQueryPipe(20)) size: number,
    @Query('q') q: string | undefined,
    @Query('filter') filter: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverSeriesLinkPage> {
    const which: HardcoverSeriesLinkFilter = SERIES_LINK_FILTERS.includes(filter as HardcoverSeriesLinkFilter)
      ? (filter as HardcoverSeriesLinkFilter)
      : 'all';
    return this.service.seriesLinks(libraryId, Math.max(1, page), Math.min(Math.max(1, size), MAX_PAGE_SIZE), q, which, user);
  }

  @Get(':libraryId/series-links/:seriesId/candidates')
  seriesCandidates(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Param('seriesId', ParseIntPipe) seriesId: number,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverSeriesCandidate[]> {
    return this.service.seriesCandidates(libraryId, seriesId, user);
  }

  @Put(':libraryId/series-links/:seriesId')
  updateSeriesLink(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Param('seriesId', ParseIntPipe) seriesId: number,
    @Body() dto: UpdateHardcoverSeriesLinkDto,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverLibraryJobStatus> {
    return this.service.updateSeriesLink(libraryId, seriesId, dto, user);
  }

  @Get(':libraryId/next')
  nextToRead(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser): Promise<HardcoverNextBook[]> {
    return this.service.nextToRead(libraryId, user);
  }

  @Get(':libraryId/status-sync')
  statusSync(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser): Promise<HardcoverStatusSyncState> {
    return this.service.statusSync(libraryId, user);
  }

  @Put(':libraryId/status-sync')
  setStatusSync(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Body() dto: HardcoverStatusSyncDto,
    @CurrentUser() user: RequestUser,
  ): Promise<HardcoverStatusSyncState> {
    return this.service.setStatusSync(libraryId, dto.enabled, user);
  }

  @Post(':libraryId/books/:bookId/irc-search')
  @HttpCode(HttpStatus.ACCEPTED)
  ircSearch(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Param('bookId', ParseIntPipe) bookId: number,
    @Body() dto: IrcSearchDto,
    @CurrentUser() user: RequestUser,
  ): Promise<IrcJobView> {
    return this.irc.search(libraryId, bookId, dto.query, user);
  }

  @Post(':libraryId/books/:bookId/irc-download')
  @HttpCode(HttpStatus.ACCEPTED)
  ircDownload(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Param('bookId', ParseIntPipe) bookId: number,
    @Body() dto: IrcDownloadDto,
    @CurrentUser() user: RequestUser,
  ): Promise<IrcJobView> {
    return this.irc.download(libraryId, bookId, dto.searchJobId, dto.index, user);
  }

  @Get(':libraryId/books/:bookId/irc-jobs/:jobId')
  ircJob(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Param('bookId', ParseIntPipe) bookId: number,
    @Param('jobId') jobId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<IrcJobView> {
    return this.irc.job(libraryId, bookId, jobId, user);
  }
}
