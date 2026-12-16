import { Permission } from '@bookorbit/types';
import { Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';

import { RequirePermission } from '../../common/decorators/require-permission.decorator';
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

  /** Pushes pending local writes to object storage now, for example before a planned restart. */
  @Post('flush')
  @RequirePermission(Permission.ManageLibraries)
  @HttpCode(HttpStatus.OK)
  flush(): Promise<CloudStorageStatusDto> {
    return this.service.flush();
  }
}
