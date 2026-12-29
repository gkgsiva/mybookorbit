import { Body, Controller, Get, Param, ParseIntPipe, Put } from '@nestjs/common';

import { AuditAction, AuditResource, Permission, type AutoMatchState } from '@bookorbit/types';

import { Auditable } from '../../common/decorators/auditable.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { AutoMatchService } from './auto-match.service';
import { AutoMatchDto } from './dto/book-sources.dto';

@Controller('book-sources/libraries/:libraryId/auto-match')
@RequirePermission(Permission.ManageLibraries)
export class AutoMatchController {
  constructor(private readonly autoMatch: AutoMatchService) {}

  @Get()
  state(@Param('libraryId', ParseIntPipe) libraryId: number, @CurrentUser() user: RequestUser): Promise<AutoMatchState> {
    return this.autoMatch.state(libraryId, user);
  }

  @Put()
  @Auditable({
    action: AuditAction.LibraryUpdate,
    resource: AuditResource.Library,
    getResourceId: (req) => parseInt(req.params['libraryId'], 10),
    description: (_, res) => `Turned nightly bucket matching ${(res as AutoMatchState).enabled ? 'on' : 'off'}`,
  })
  set(@Param('libraryId', ParseIntPipe) libraryId: number, @Body() dto: AutoMatchDto, @CurrentUser() user: RequestUser): Promise<AutoMatchState> {
    return this.autoMatch.set(libraryId, dto.enabled, user);
  }
}
