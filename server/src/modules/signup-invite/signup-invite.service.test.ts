import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RequestUser } from '../../common/types/request-user';
import { AuthService } from '../auth/auth.service';
import { UserService } from '../user/user.service';
import type { JoinWithInviteDto } from './dto/join-with-invite.dto';
import type { RegisterOptions } from './register-options';
import { SignupInviteRepository } from './signup-invite.repository';
import { SignupInviteService } from './signup-invite.service';

const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345';
const admin = { id: 1, isSuperuser: true } as RequestUser;

function joinDto(token = TOKEN): JoinWithInviteDto {
  return { token, username: 'reader', name: 'Reader', email: 'reader@example.com', password: 'Secret123' };
}

describe('SignupInviteService', () => {
  let service: SignupInviteService;
  const repo = {
    findLink: vi.fn(),
    saveLink: vi.fn(),
    deleteLink: vi.fn(),
    addRequest: vi.fn(),
    isPending: vi.fn(),
    removeRequest: vi.fn(),
    dropActivated: vi.fn(),
    listPending: vi.fn(),
  };
  const authService = { register: vi.fn() };
  const userService = { updateUser: vi.fn(), deleteUser: vi.fn() };

  beforeEach(async () => {
    vi.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        SignupInviteService,
        { provide: SignupInviteRepository, useValue: repo },
        { provide: AuthService, useValue: authService },
        { provide: UserService, useValue: userService },
      ],
    }).compile();
    service = moduleRef.get(SignupInviteService);
  });

  it('reports a link as valid only when it matches the saved token', async () => {
    repo.findLink.mockResolvedValue({ token: TOKEN, createdAt: new Date() });
    await expect(service.check(TOKEN)).resolves.toEqual({ valid: true });
    await expect(service.check(`${TOKEN}x`)).resolves.toEqual({ valid: false });
    repo.findLink.mockResolvedValue(null);
    await expect(service.check(TOKEN)).resolves.toEqual({ valid: false });
  });

  it('creates a new random token when the link is reset', async () => {
    repo.saveLink.mockImplementation((token: string) => Promise.resolve({ token, createdAt: new Date('2026-12-18T00:00:00Z') }));
    const first = await service.resetLink(admin);
    const second = await service.resetLink(admin);
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(second.token).not.toBe(first.token);
    expect(repo.saveLink).toHaveBeenCalledWith(first.token, admin.id);
  });

  it('registers a suspended account and records the request in the same transaction', async () => {
    repo.findLink.mockResolvedValue({ token: TOKEN, createdAt: new Date() });
    authService.register.mockImplementation(async (_dto: unknown, options: RegisterOptions) => {
      await options.afterCreate?.('tx' as never, 42);
      return { id: 42, username: 'reader', name: 'Reader' };
    });

    await expect(service.join(joinDto())).resolves.toEqual({ status: 'pending' });

    const [registration, options] = authService.register.mock.calls[0] as [Record<string, unknown>, RegisterOptions];
    expect(registration).not.toHaveProperty('token');
    expect(options).toMatchObject({ invited: true, pending: true });
    expect(repo.addRequest).toHaveBeenCalledWith('tx', 42);
  });

  it('refuses to register with a wrong or turned-off link', async () => {
    repo.findLink.mockResolvedValue(null);
    await expect(service.join(joinDto())).rejects.toBeInstanceOf(ForbiddenException);
    expect(authService.register).not.toHaveBeenCalled();
  });

  it('approves a pending request by activating the account', async () => {
    repo.isPending.mockResolvedValue(true);
    await service.approve(42, admin);
    expect(userService.updateUser).toHaveBeenCalledWith(42, { active: true }, admin);
    expect(repo.removeRequest).toHaveBeenCalledWith(42);
  });

  it('rejects a pending request by deleting the account', async () => {
    repo.isPending.mockResolvedValue(true);
    await service.reject(42, admin);
    expect(userService.deleteUser).toHaveBeenCalledWith(42, admin);
  });

  it('never activates or deletes an account that is not a pending request', async () => {
    repo.isPending.mockResolvedValue(false);
    await expect(service.approve(7, admin)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.reject(7, admin)).rejects.toBeInstanceOf(NotFoundException);
    expect(userService.updateUser).not.toHaveBeenCalled();
    expect(userService.deleteUser).not.toHaveBeenCalled();
  });
});
