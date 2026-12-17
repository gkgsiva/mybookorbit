import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';

import {
  Permission,
  type HardcoverBucketFile,
  type HardcoverLibraryJobStatus,
  type HardcoverLibrarySummary,
  type HardcoverUnmatchedPage,
} from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { OptionalIntQueryPipe } from '../../common/pipes/optional-int-query.pipe';
import type { RequestUser } from '../../common/types/request-user';
import { CreateHardcoverLibraryDto, HardcoverAutoMatchDto, HardcoverMatchDto, UpdateHardcoverLibraryDto } from './dto/hardcover-library.dto';
import { HardcoverLibraryService } from './hardcover-library.service';

const MAX_PAGE_SIZE = 100;

@Controller('hardcover-libraries')
@RequirePermission(Permission.ManageLibraries)
export class HardcoverLibraryController {
  constructor(private readonly service: HardcoverLibraryService) {}

  @Get()
  libraryIds(@CurrentUser() user: RequestUser): Promise<number[]> {
    return this.service.libraryIds(user);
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

  @Get(':libraryId/bucket-folders')
  bucketFolders(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Query('prefix') prefix: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<string[]> {
    return this.service.bucketFolders(libraryId, prefix, user);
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
    return this.service.match(libraryId, dto.bookId, dto.objectKey, user);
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
}
