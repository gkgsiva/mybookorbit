import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import { Permission, type SignupInviteCheck, type SignupInviteLink, type SignupJoinResponse, type SignupRequestsResponse } from '@bookorbit/types';

import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { INVITE_TOKEN_PATTERN, JoinWithInviteDto } from './dto/join-with-invite.dto';
import { SignupInviteService } from './signup-invite.service';

const ONE_MINUTE_MS = 60_000;

@Controller('signup-invites')
export class SignupInviteController {
  constructor(private readonly service: SignupInviteService) {}

  @Get('link')
  @RequirePermission(Permission.ManageUsers)
  getLink(): Promise<SignupInviteLink> {
    return this.service.getLink();
  }

  @Post('link')
  @InteractiveOnly()
  @RequirePermission(Permission.ManageUsers)
  resetLink(@CurrentUser() user: RequestUser): Promise<SignupInviteLink> {
    return this.service.resetLink(user);
  }

  @Delete('link')
  @InteractiveOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission(Permission.ManageUsers)
  disableLink(@CurrentUser() user: RequestUser): Promise<void> {
    return this.service.disableLink(user);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: ONE_MINUTE_MS } })
  @Get('check/:token')
  async check(@Param('token') token: string): Promise<SignupInviteCheck> {
    if (!INVITE_TOKEN_PATTERN.test(token)) return { valid: false };
    return this.service.check(token);
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: ONE_MINUTE_MS } })
  @Post('join')
  join(@Body() dto: JoinWithInviteDto): Promise<SignupJoinResponse> {
    return this.service.join(dto);
  }

  @Get('requests')
  @RequirePermission(Permission.ManageUsers)
  listRequests(): Promise<SignupRequestsResponse> {
    return this.service.listRequests();
  }

  @Post('requests/:userId/approve')
  @InteractiveOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission(Permission.ManageUsers)
  approve(@Param('userId', ParseIntPipe) userId: number, @CurrentUser() user: RequestUser): Promise<void> {
    return this.service.approve(userId, user);
  }

  @Delete('requests/:userId')
  @InteractiveOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission(Permission.ManageUsers)
  reject(@Param('userId', ParseIntPipe) userId: number, @CurrentUser() user: RequestUser): Promise<void> {
    return this.service.reject(userId, user);
  }
}
