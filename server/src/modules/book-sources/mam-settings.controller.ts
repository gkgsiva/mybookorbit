import { Body, Controller, Get, Put } from '@nestjs/common';

import { AuditAction, AuditResource, Permission, type MamSwitchState } from '@bookorbit/types';

import { Auditable } from '../../common/decorators/auditable.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { MamSwitchDto } from './dto/mam.dto';
import { MamSwitch } from './mam-switch.service';

@Controller('book-sources/mam')
@RequirePermission(Permission.ManageAppSettings)
export class MamSettingsController {
  constructor(private readonly mamSwitch: MamSwitch) {}

  @Get()
  state(): Promise<MamSwitchState> {
    return this.mamSwitch.state();
  }

  @Put()
  @Auditable({ action: AuditAction.AppSettingsUpdate, resource: AuditResource.AppSettings, description: 'Switched MyAnonamouse downloads on or off' })
  set(@Body() dto: MamSwitchDto, @CurrentUser() user: RequestUser): Promise<MamSwitchState> {
    return this.mamSwitch.set(dto.enabled, user.id);
  }
}
