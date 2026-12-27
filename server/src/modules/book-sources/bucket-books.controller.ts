import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';

import { Permission, type BucketBookPage, type BucketBooksStatus, type BucketCreateStatus, type BucketScanStatus } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { BucketBooksService } from './bucket-books.service';
import { BucketBooksDto, BucketCreateOptionsDto, CreateBucketBooksDto, EditBucketBookDto, HideBucketBooksDto } from './dto/bucket-books.dto';

@Controller('book-sources')
@RequirePermission(Permission.ManageLibraries)
export class BucketBooksController {
  constructor(private readonly service: BucketBooksService) {}

  @Post('bucket/scan')
  @HttpCode(HttpStatus.ACCEPTED)
  scan(): BucketScanStatus {
    return this.service.scan();
  }

  @Patch('bucket/works/:workId')
  edit(@Param('workId') workId: string, @Body() dto: EditBucketBookDto): Promise<{ workId: string }> {
    return this.service.edit(workId, dto);
  }

  @Post('bucket/works/hide')
  @HttpCode(HttpStatus.NO_CONTENT)
  hide(@Body() { workIds, hidden }: HideBucketBooksDto): Promise<void> {
    return this.service.hide(workIds, hidden);
  }

  @Get('libraries/:libraryId/new-books')
  page(@Param('libraryId', ParseIntPipe) libraryId: number, @Query() dto: BucketBooksDto, @CurrentUser() user: RequestUser): Promise<BucketBookPage> {
    return this.service.page(libraryId, dto, user);
  }

  @Get('libraries/:libraryId/new-books/status')
  status(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser): Promise<BucketBooksStatus> {
    return this.service.status(libraryId, user);
  }

  @Post('libraries/:libraryId/new-books')
  @HttpCode(HttpStatus.ACCEPTED)
  create(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Body() dto: CreateBucketBooksDto,
    @CurrentUser() user: RequestUser,
  ): Promise<BucketCreateStatus> {
    return this.service.create(libraryId, dto, user);
  }

  @Post('libraries/:libraryId/new-books/clear')
  @HttpCode(HttpStatus.ACCEPTED)
  createClear(
    @Param('libraryId', ParseIntPipe) libraryId: number,
    @Body() dto: BucketCreateOptionsDto,
    @CurrentUser() user: RequestUser,
  ): Promise<BucketCreateStatus> {
    return this.service.createClear(libraryId, dto, user);
  }

  @Post('libraries/:libraryId/new-books/stop')
  @HttpCode(HttpStatus.ACCEPTED)
  stop(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser): Promise<BucketCreateStatus> {
    return this.service.stop(libraryId, user);
  }
}
