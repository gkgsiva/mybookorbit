import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';

import { Permission, type MamDownloadStatus, type MamSearch } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { MamDownloadDto, MamFileDto, MamSearchDto } from './dto/mam.dto';
import { MamDownloadsService } from './mam-downloads.service';
import { MamSearchService } from './mam-search.service';
import { MamSwitch } from './mam-switch.service';

/** For people who manage libraries only: searches and downloads use one MyAnonamouse account. */
@Controller('book-sources/books/:bookId/mam')
@RequirePermission(Permission.ManageLibraries)
export class MamController {
  constructor(
    private readonly downloads: MamDownloadsService,
    private readonly searches: MamSearchService,
    private readonly mamSwitch: MamSwitch,
  ) {}

  private async assertEnabled(): Promise<void> {
    if (!(await this.mamSwitch.enabled())) throw new ServiceUnavailableException('MyAnonamouse downloads are turned off on this server');
  }

  @Post('searches')
  @HttpCode(HttpStatus.ACCEPTED)
  async search(@Param('bookId', ParseIntPipe) bookId: number, @Body() dto: MamSearchDto, @CurrentUser() user: RequestUser): Promise<MamSearch> {
    await this.assertEnabled();
    return this.searches.start(bookId, dto.query, user);
  }

  @Get('searches/:searchId')
  async searchResult(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Param('searchId', ParseUUIDPipe) searchId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<MamSearch> {
    await this.assertEnabled();
    return this.searches.get(bookId, searchId, user);
  }

  @Get('download')
  async status(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser): Promise<MamDownloadStatus> {
    await this.assertEnabled();
    return { download: await this.downloads.status(bookId, user) };
  }

  @Post('download')
  @HttpCode(HttpStatus.ACCEPTED)
  async start(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Body() dto: MamDownloadDto,
    @CurrentUser() user: RequestUser,
  ): Promise<MamDownloadStatus> {
    await this.assertEnabled();
    return { download: await this.downloads.start(bookId, dto.searchId, dto.torrentId, dto.useWedge === true, user) };
  }

  @Post('download/file')
  @HttpCode(HttpStatus.NO_CONTENT)
  async chooseFile(@Param('bookId', ParseIntPipe) bookId: number, @Body() dto: MamFileDto, @CurrentUser() user: RequestUser): Promise<void> {
    await this.assertEnabled();
    return this.downloads.chooseFile(bookId, dto.path, user);
  }

  @Delete('download')
  @HttpCode(HttpStatus.NO_CONTENT)
  async stop(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser): Promise<void> {
    await this.assertEnabled();
    return this.downloads.stop(bookId, user);
  }
}
