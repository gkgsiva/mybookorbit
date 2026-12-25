import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'crypto';

import type { SignupInviteCheck, SignupInviteLink, SignupJoinResponse, SignupRequestsResponse } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AuthService } from '../auth/auth.service';
import { UserService } from '../user/user.service';
import type { JoinWithInviteDto } from './dto/join-with-invite.dto';
import { SignupInviteRepository } from './signup-invite.repository';

const MAX_LISTED_REQUESTS = 200;

function errorFields(error: unknown): string {
  const errorClass = error instanceof Error ? error.constructor.name : 'Error';
  const message = sanitizeLogValue(error instanceof Error ? error.message : String(error));
  return `errorClass=${errorClass} error="${message}"`;
}

function sameToken(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

@Injectable()
export class SignupInviteService {
  private readonly logger = new Logger(SignupInviteService.name);

  constructor(
    private readonly repo: SignupInviteRepository,
    private readonly authService: AuthService,
    private readonly userService: UserService,
  ) {}

  async getLink(): Promise<SignupInviteLink> {
    const row = await this.repo.findLink();
    return { token: row?.token ?? null, createdAt: row?.createdAt.toISOString() ?? null };
  }

  async resetLink(requester: RequestUser): Promise<SignupInviteLink> {
    const row = await this.repo.saveLink(randomBytes(24).toString('base64url'), requester.id);
    this.logger.log(`[signup_invite.reset_link] [end] userId=${requester.id} - invite link created`);
    return { token: row.token, createdAt: row.createdAt.toISOString() };
  }

  async disableLink(requester: RequestUser): Promise<void> {
    await this.repo.deleteLink();
    this.logger.log(`[signup_invite.disable_link] [end] userId=${requester.id} - invite link turned off`);
  }

  async check(token: string): Promise<SignupInviteCheck> {
    return { valid: await this.isValidToken(token) };
  }

  async join(dto: JoinWithInviteDto): Promise<SignupJoinResponse> {
    const startedAt = Date.now();
    if (!(await this.isValidToken(dto.token))) throw new ForbiddenException('This invite link is no longer valid');

    const registration = { username: dto.username, name: dto.name, email: dto.email, password: dto.password };
    try {
      const user = await this.authService.register(registration, {
        invited: true,
        pending: true,
        afterCreate: (tx, userId) => this.repo.addRequest(tx, userId),
      });
      this.logger.log(
        `[signup_invite.join] [end] userId=${user.id} username="${sanitizeLogValue(user.username)}" durationMs=${Date.now() - startedAt} - signup request waiting for approval`,
      );
      return { status: 'pending' };
    } catch (error) {
      this.logger.warn(`[signup_invite.join] [fail] durationMs=${Date.now() - startedAt} ${errorFields(error)} - signup request failed`);
      throw error;
    }
  }

  async listRequests(): Promise<SignupRequestsResponse> {
    await this.repo.dropActivated();
    const { items, total } = await this.repo.listPending(MAX_LISTED_REQUESTS);
    return { items: items.map((item) => ({ ...item, requestedAt: item.requestedAt.toISOString() })), total };
  }

  async approve(userId: number, requester: RequestUser): Promise<void> {
    await this.assertPending(userId);
    await this.userService.updateUser(userId, { active: true }, requester);
    await this.repo.removeRequest(userId);
    this.logger.log(`[signup_invite.approve] [end] userId=${userId} approvedBy=${requester.id} - signup request approved`);
  }

  async reject(userId: number, requester: RequestUser): Promise<void> {
    await this.assertPending(userId);
    await this.userService.deleteUser(userId, requester);
    this.logger.log(`[signup_invite.reject] [end] userId=${userId} rejectedBy=${requester.id} - signup request rejected and account deleted`);
  }

  private async assertPending(userId: number): Promise<void> {
    if (!(await this.repo.isPending(userId))) throw new NotFoundException('No pending signup request for this user');
  }

  private async isValidToken(token: string): Promise<boolean> {
    const link = await this.repo.findLink();
    return !!link && sameToken(link.token, token);
  }
}
