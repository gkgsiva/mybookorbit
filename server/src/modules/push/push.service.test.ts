import { createECDH } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { sendNotification, WebPushError } from 'web-push';

import { PushSubscriptionDto } from './dto/push-subscription.dto';
import { PushController } from './push.controller';
import { PushService } from './push.service';
import { deriveVapidKeys } from './vapid-keys';

vi.mock('web-push', async (original) => ({ ...(await original<object>()), sendNotification: vi.fn() }));

const send = vi.mocked(sendNotification);
const device = (id: number) => ({ id, userId: 1, endpoint: `https://web.push.apple.com/${id}`, p256dh: 'p', auth: 'a', seenAt: new Date() });
const PAYLOAD = { title: 'New book', body: 'The Hunter', url: '/collection/4', tag: 't' };
const refused = (status: number) => new WebPushError('refused', status, {}, 'reason', 'https://web.push.apple.com/1');

describe('PushService', () => {
  const repo = { save: vi.fn(), remove: vi.fn(), removeExpired: vi.fn(), ofUsers: vi.fn(), ofDevice: vi.fn() };
  const make = (appUrl = 'https://books.example') => new PushService(repo as never, { jwtSecret: 'secret' } as never, { appUrl } as never);

  beforeEach(() => vi.resetAllMocks());

  it('has one key pair per secret', () => {
    const keys = deriveVapidKeys('secret');
    expect(deriveVapidKeys('secret')).toEqual(keys);
    expect(deriveVapidKeys('other').publicKey).not.toBe(keys.publicKey);
    const curve = createECDH('prime256v1');
    curve.setPrivateKey(keys.privateKey, 'base64url');
    expect(curve.getPublicKey('base64url')).toBe(keys.publicKey);
    expect(make().publicKey).toBe(keys.publicKey);
  });

  it('sends to every device and forgets the ones that are gone', async () => {
    repo.ofUsers.mockResolvedValue([device(1), device(2), device(3)]);
    send
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(refused(410))
      .mockRejectedValueOnce(refused(500));
    await make().sendToUsers([1], { ...PAYLOAD, body: 'x'.repeat(5000) });
    expect(repo.removeExpired).toHaveBeenCalledExactlyOnceWith(2);
    const [target, text, options] = send.mock.calls[0];
    expect(target).toEqual({ endpoint: 'https://web.push.apple.com/1', keys: { p256dh: 'p', auth: 'a' } });
    expect(Buffer.byteLength(text as string)).toBeLessThan(1000);
    expect(options).toMatchObject({ vapidDetails: { subject: 'https://books.example' }, timeout: 10_000 });
  });

  it('never throws at whoever has news', async () => {
    repo.ofUsers.mockRejectedValue(new Error('database away'));
    await expect(make().sendToUsers([1], PAYLOAD)).resolves.toBeUndefined();
  });

  it('tests one device of the user, with a contact address that Apple takes', async () => {
    const service = make('http://localhost:6263');
    repo.ofDevice.mockResolvedValueOnce(null);
    await expect(service.test(1, 'e')).rejects.toMatchObject({ status: 404 });
    repo.ofDevice.mockResolvedValue(device(1));
    send
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(refused(404))
      .mockRejectedValueOnce(new Error('socket hang up'));
    await service.test(1, 'e');
    expect(send.mock.calls[0][2]?.vapidDetails?.subject).toMatch(/^https:/);
    await expect(service.test(1, 'e')).rejects.toMatchObject({ status: 404 });
    await expect(service.test(1, 'e')).rejects.toMatchObject({ status: 502 });
  });

  it('acts for the signed-in user only', async () => {
    const controller = new PushController(make());
    const user = { id: 1 } as never;
    const dto = { endpoint: 'https://web.push.apple.com/1', p256dh: 'p', auth: 'a' };
    expect(controller.key().publicKey).toHaveLength(87);
    await controller.subscribe(dto, user);
    expect(repo.save).toHaveBeenCalledWith(1, dto);
    await controller.unsubscribe({ endpoint: dto.endpoint }, user);
    expect(repo.remove).toHaveBeenCalledWith(1, dto.endpoint);
    repo.ofDevice.mockResolvedValue(null);
    await expect(controller.test({ endpoint: dto.endpoint }, user)).rejects.toMatchObject({ status: 404 });
  });
});

describe('PushSubscriptionDto', () => {
  const keys = { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) };
  const errors = (value: object) => validate(plainToInstance(PushSubscriptionDto, value));

  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://web.push.apple.com/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ])('takes %s', async (endpoint) => {
    expect(await errors({ endpoint, ...keys })).toEqual([]);
  });

  it.each([
    'http://web.push.apple.com/abc',
    'https://web.push.apple.com:8443/abc',
    'https://169.254.169.254/latest',
    'https://push.apple.com.evil.example/abc',
    'https://evilpush.apple.com/abc',
    'https://user@fcm.googleapis.com/abc',
    'not an address',
    7,
  ])('refuses %s', async (endpoint) => {
    expect(await errors({ endpoint, ...keys })).not.toEqual([]);
  });

  it('refuses keys of another shape', async () => {
    const endpoint = 'https://web.push.apple.com/abc';
    expect(await errors({ endpoint, p256dh: 'short', auth: keys.auth })).toHaveLength(1);
    expect(await errors({ endpoint, p256dh: keys.p256dh, auth: '' })).toHaveLength(1);
  });
});
