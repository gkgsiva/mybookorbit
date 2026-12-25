import { Permission, type CloudBookFolder } from '@bookorbit/types';
import { Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CloudStorageService } from './cloud-storage.service';
import { CloudStorageStatusDto } from './dto/cloud-storage-status.dto';

@Controller('cloud-storage')
export class CloudStorageController {
  constructor(private readonly service: CloudStorageService) {}

  @Get('status')
  @RequirePermission(Permission.ManageLibraries)
  status(): Promise<CloudStorageStatusDto> {
    return this.service.status();
  }

  @Get('books/:bookId/folder')
  bookFolder(@Param('bookId', ParseIntPipe) bookId: number, @CurrentUser() user: RequestUser): Promise<CloudBookFolder> {
    return this.service.bookFolder(bookId, user);
  }

  /** Pushes pending local writes to object storage now, for example before a planned restart. */
  @Post('flush')
  @RequirePermission(Permission.ManageLibraries)
  @HttpCode(HttpStatus.OK)
  flush(): Promise<CloudStorageStatusDto> {
    return this.service.flush();
  }
}
