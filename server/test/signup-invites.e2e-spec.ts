import { randomUUID } from 'crypto';

import { Permission } from '@bookorbit/types';
import type { SignupInviteLink, SignupRequestsResponse } from '@bookorbit/types';
import { eq } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import { AppSettingsService } from '../src/modules/app-settings/app-settings.service';
import {
  authHeader,
  closeUsersAdminLifecycleE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  createUsersAdminLifecycleE2EContext,
  type CreatedLibrary,
  type TestUserSession,
  type UsersAdminLifecycleE2EContext,
} from './e2e/users-admin-lifecycle/users-admin-lifecycle-harness';

const BASE = '/api/v1/signup-invites';
const RUN_ID = randomUUID().slice(0, 8);
const PASSWORD = 'JoinReader123';

describe('Signup invites (e2e)', { timeout: 120_000 }, () => {
  let ctx!: UsersAdminLifecycleE2EContext;
  let library!: CreatedLibrary;
  let manager!: TestUserSession;
  let regular!: TestUserSession;
  let addressSuffix = 1;

  beforeAll(async () => {
    ctx = await createUsersAdminLifecycleE2EContext();
    library = await createLibraryWithFolder(ctx);
    manager = await createUserAndLogin(ctx, { permissions: [Permission.ManageUsers] });
    regular = await createUserAndLogin(ctx);
    vi.spyOn(ctx.app.get(AppSettingsService), 'getDefaultLibraryAccessLibraryIds').mockResolvedValue([library.libraryId]);
  }, 180_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    if (ctx) await closeUsersAdminLifecycleE2EContext(ctx);
  });

  async function createLink(): Promise<string> {
    const response = await ctx.app.inject({ method: 'POST', url: `${BASE}/link`, headers: authHeader(manager.accessToken) });
    expect(response.statusCode).toBe(201);
    return response.json<SignupInviteLink>().token as string;
  }

  function join(token: string, username: string) {
    return ctx.app.inject({
      method: 'POST',
      url: `${BASE}/join`,
      remoteAddress: `10.9.0.${addressSuffix++}`,
      payload: { token, username, name: 'Invited Reader', email: `${username}@example.com`, password: PASSWORD },
    });
  }

  function login(username: string) {
    return ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      remoteAddress: `10.9.1.${addressSuffix++}`,
      payload: { username, password: PASSWORD },
    });
  }

  async function pendingRequest(username: string) {
    const response = await ctx.app.inject({ method: 'GET', url: `${BASE}/requests`, headers: authHeader(manager.accessToken) });
    expect(response.statusCode).toBe(200);
    return response.json<SignupRequestsResponse>().items.find((item) => item.username === username);
  }

  it('holds an invited account until a manager approves it, then grants only the starting libraries', async () => {
    const token = await createLink();
    const joined = await join(token, `invite-approved-${RUN_ID}`);
    expect(joined.statusCode).toBe(201);
    expect(joined.json()).toEqual({ status: 'pending' });
    expect((await login(`invite-approved-${RUN_ID}`)).statusCode).toBe(401);

    const request = await pendingRequest(`invite-approved-${RUN_ID}`);
    expect(request).toMatchObject({ name: 'Invited Reader', email: `invite-approved-${RUN_ID}@example.com` });
    const userId = request!.userId;

    const approved = await ctx.app.inject({
      method: 'POST',
      url: `${BASE}/requests/${userId}/approve`,
      headers: authHeader(manager.accessToken),
    });
    expect(approved.statusCode).toBe(204);
    expect((await login(`invite-approved-${RUN_ID}`)).statusCode).toBe(200);
    expect(await pendingRequest(`invite-approved-${RUN_ID}`)).toBeUndefined();

    const access = await ctx.db.query.userLibraryAccess.findMany({ where: eq(schema.userLibraryAccess.userId, userId) });
    expect(access.map((row) => row.libraryId)).toEqual([library.libraryId]);
    const permissions = await ctx.db.select().from(schema.userPermissions).where(eq(schema.userPermissions.userId, userId));
    expect(permissions).toEqual([]);
  });

  it('deletes the account when a request is rejected', async () => {
    const token = await createLink();
    await join(token, `invite-rejected-${RUN_ID}`);
    const request = await pendingRequest(`invite-rejected-${RUN_ID}`);

    const rejected = await ctx.app.inject({
      method: 'DELETE',
      url: `${BASE}/requests/${request!.userId}`,
      headers: authHeader(manager.accessToken),
    });
    expect(rejected.statusCode).toBe(204);
    expect(await ctx.db.query.users.findFirst({ where: eq(schema.users.id, request!.userId) })).toBeUndefined();
  });

  it('stops accepting a replaced or turned-off link', async () => {
    const oldToken = await createLink();
    const newToken = await createLink();
    expect((await join(oldToken, `invite-old-link-${RUN_ID}`)).statusCode).toBe(403);

    const disabled = await ctx.app.inject({ method: 'DELETE', url: `${BASE}/link`, headers: authHeader(manager.accessToken) });
    expect(disabled.statusCode).toBe(204);
    const check = await ctx.app.inject({ method: 'GET', url: `${BASE}/check/${newToken}` });
    expect(check.json()).toEqual({ valid: false });
    expect((await join(newToken, `invite-disabled-link-${RUN_ID}`)).statusCode).toBe(403);
  });

  it('refuses everyone without the Manage users permission', async () => {
    for (const [method, path] of [
      ['GET', '/link'],
      ['POST', '/link'],
      ['DELETE', '/link'],
      ['GET', '/requests'],
      ['POST', `/requests/${regular.userId}/approve`],
      ['DELETE', `/requests/${regular.userId}`],
    ] as const) {
      const url = `${BASE}${path}`;
      expect((await ctx.app.inject({ method, url, headers: authHeader(regular.accessToken) })).statusCode, `${method} ${path}`).toBe(403);
      expect((await ctx.app.inject({ method, url })).statusCode, `${method} ${path} anonymous`).toBe(401);
    }
  });

  it('never deletes an ordinary account through the requests route', async () => {
    const response = await ctx.app.inject({
      method: 'DELETE',
      url: `${BASE}/requests/${regular.userId}`,
      headers: authHeader(manager.accessToken),
    });
    expect(response.statusCode).toBe(404);
  });
});
