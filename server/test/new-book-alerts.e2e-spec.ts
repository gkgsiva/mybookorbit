import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { sendNotification, WebPushError } from 'web-push';
import { Permission, type MetadataCandidate, type NotificationPage } from '@bookorbit/types';

import { pushSubscriptions } from '../src/db/cloud-schema';
import * as schema from '../src/db/schema';
import { CollectionFollowingService } from '../src/modules/collection/collection-following.service';
import { AudibleDiscoveryService } from '../src/modules/metadata-fetch/audible-discovery.service';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  grantLibraryAccess,
  type AuthorizationMatrixE2EContext,
} from './e2e/authorization-matrix/authorization-matrix-harness';

vi.mock('web-push', async (original) => ({ ...(await original<object>()), sendNotification: vi.fn().mockResolvedValue({}) }));

const send = vi.mocked(sendNotification);
const device = () => ({ endpoint: `https://web.push.apple.com/${randomUUID()}`, p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) });

describe('new book alerts (e2e)', { timeout: 120_000 }, () => {
  let ctx!: AuthorizationMatrixE2EContext;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
  }, 60_000);

  afterAll(async () => {
    if (ctx) await closeAuthorizationMatrixE2EContext(ctx);
  });

  beforeEach(() => send.mockClear());

  async function call<T>(
    token: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
    status = 200,
  ): Promise<T> {
    const response = await ctx.app.inject({ method, url: `/api/v1${url}`, headers: authHeader(token), payload });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body ? response.json() : undefined) as T;
  }

  it('announces a new book of a followed author once, in the app and on the device', async () => {
    const library = await createLibraryWithFolder(ctx);
    const authorName = `Alert Author ${randomUUID()}`;
    const anchor = { libraryId: library.libraryId, title: `Anchor ${randomUUID()}`, authors: [authorName] };
    await call(ctx.adminToken, 'POST', '/books/metadata-only', { ...anchor, providerIdentifiers: { fixture: randomUUID() } }, 201);
    const [author] = await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, authorName));
    const reader = await createUserAndLogin(ctx, { permissions: [Permission.NotificationAccess] });
    await grantLibraryAccess(ctx, reader.userId, library.libraryId, 'editor');

    const follow = async () => {
      const payload = { name: `Alerts ${randomUUID()}`, icon: 'user', libraryId: library.libraryId, type: 'author', authorId: author.id };
      const { id } = await call<{ id: number }>(reader.accessToken, 'POST', '/collections', payload, 201);
      await call(reader.accessToken, 'PATCH', `/collections/${id}/following`, { followingEnabled: true });
      return id;
    };
    const collectionId = await follow();
    const phone = device();
    await call(reader.accessToken, 'PUT', '/push/subscription', phone, 204);

    const candidate = (title: string, publishedDate?: string): MetadataCandidate => ({
      provider: 'audible',
      providerId: randomUUID(),
      title,
      authors: [authorName],
      publishedDate,
    });
    const audible = ctx.app.get(AudibleDiscoveryService);
    vi.spyOn(audible, 'enabledIn').mockReturnValue(true);
    const releases = vi.spyOn(audible, 'releases');
    const check = async (...found: MetadataCandidate[]) => {
      releases.mockResolvedValue(found);
      const due = { nextDiscoveryAt: new Date(0) };
      await ctx.db.update(schema.collectionHierarchy).set(due).where(eq(schema.collectionHierarchy.authorId, author.id));
      await ctx.app.get(CollectionFollowingService).runScheduledChecks();
    };
    const alerts = async () => (await call<NotificationPage>(reader.accessToken, 'GET', '/notifications')).items;

    const known = candidate('Already Out', '2026-01-01');
    await check(known);
    expect(await alerts()).toEqual([]);

    const fresh = candidate('The Next One', '2099-03-03');
    await check(known, candidate('Forgotten Oldie', '1990-01-01'), { ...candidate('x'), title: anchor.title }, fresh);
    const [alert, ...others] = await alerts();
    expect(others).toEqual([]);
    expect(alert).toMatchObject({
      type: 'followed_books_found',
      title: `New book by ${authorName}`,
      message: 'The Next One, out on 3 March 2099',
      actionUrl: `/collection/${collectionId}`,
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0].endpoint).toBe(phone.endpoint);
    expect(JSON.parse(send.mock.calls[0][1] as string)).toMatchObject({ title: `New book by ${authorName}`, url: `/collection/${collectionId}` });

    await check(known, fresh);
    expect(await alerts()).toHaveLength(1);

    await follow();
    await check(known, fresh);
    const second = candidate('One More');
    await check(known, fresh, second);
    expect((await alerts()).filter((item) => item.message === 'One More')).toHaveLength(1);
  });

  it('keeps a device with whoever uses it, and only reaches people who may see notifications', async () => {
    const first = await createUserAndLogin(ctx, { permissions: [Permission.NotificationAccess] });
    const second = await createUserAndLogin(ctx, { permissions: [Permission.NotificationAccess] });
    const outsider = await createUserAndLogin(ctx);
    const phone = device();
    const owners = () =>
      ctx.db.select({ userId: pushSubscriptions.userId }).from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, phone.endpoint));

    await call(outsider.accessToken, 'GET', '/push/key', undefined, 403);
    await call(first.accessToken, 'PUT', '/push/subscription', { ...phone, endpoint: 'https://127.0.0.1/x' }, 400);
    await call(first.accessToken, 'PUT', '/push/subscription', phone, 204);
    await call(second.accessToken, 'POST', '/push/test', { endpoint: phone.endpoint }, 404);
    await call(second.accessToken, 'PUT', '/push/subscription', phone, 204);
    expect(await owners()).toEqual([{ userId: second.userId }]);
    await call(first.accessToken, 'DELETE', '/push/subscription', { endpoint: phone.endpoint }, 204);
    expect(await owners()).toHaveLength(1);

    await call(second.accessToken, 'POST', '/push/test', { endpoint: phone.endpoint }, 204);
    expect(send).toHaveBeenCalledTimes(1);
    send.mockRejectedValueOnce(new WebPushError('gone', 410, {}, '', phone.endpoint));
    await call(second.accessToken, 'POST', '/push/test', { endpoint: phone.endpoint }, 404);
    expect(await owners()).toEqual([]);
  });
});
