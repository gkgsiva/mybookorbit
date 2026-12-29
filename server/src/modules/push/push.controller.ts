import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Post, Put } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Permission, type PushKeyResponse } from '@bookorbit/types';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PushEndpointDto, PushSubscriptionDto } from './dto/push-subscription.dto';
import { PushService } from './push.service';

/** Fork feature: notifications on devices where the app is closed. See docs/NEW_BOOK_ALERTS.md. */
@Controller('push')
@RequirePermission(Permission.NotificationAccess)
@ForbidPermission(Permission.DemoRestricted, 'Demo-restricted account cannot access notifications')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('key')
  key(): PushKeyResponse {
    return { publicKey: this.push.publicKey };
  }

  @Put('subscription')
  @HttpCode(HttpStatus.NO_CONTENT)
  subscribe(@Body() dto: PushSubscriptionDto, @CurrentUser() user: RequestUser): Promise<void> {
    return this.push.subscribe(user.id, dto);
  }

  @Delete('subscription')
  @HttpCode(HttpStatus.NO_CONTENT)
  unsubscribe(@Body() dto: PushEndpointDto, @CurrentUser() user: RequestUser): Promise<void> {
    return this.push.unsubscribe(user.id, dto.endpoint);
  }

  @Post('test')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  test(@Body() dto: PushEndpointDto, @CurrentUser() user: RequestUser): Promise<void> {
    return this.push.test(user.id, dto.endpoint);
  }
}
