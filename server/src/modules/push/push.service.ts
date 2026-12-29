import { BadGatewayException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { sendNotification, WebPushError } from 'web-push';

import type { PushPayload } from '@bookorbit/types';

import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { appConfig, authConfig } from '../../config/config';
import type { PushSubscriptionRow } from '../../db/cloud-schema';
import type { PushSubscriptionDto } from './dto/push-subscription.dto';
import { PushRepository } from './push.repository';
import { deriveVapidKeys, type VapidKeys } from './vapid-keys';

const CONCURRENCY = 5;
const TIMEOUT_MS = 10_000;
/** How long a push service keeps a message for a device that is off. */
const TTL_SECONDS = 7 * 24 * 60 * 60;
/** A message has to fit in 4096 bytes once encrypted. */
const MAX_TEXT_LENGTH = 300;
/** Apple refuses a contact address that is not a real one. */
const FALLBACK_CONTACT = 'https://github.com/bookorbit/bookorbit';

type Outcome = 'sent' | 'expired' | 'failed';

/** Notifications on devices where the app is closed, through the push service of their browser. */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly keys: VapidKeys;
  private readonly contact: string;

  constructor(
    private readonly repo: PushRepository,
    @Inject(authConfig.KEY) auth: ConfigType<typeof authConfig>,
    @Inject(appConfig.KEY) app: ConfigType<typeof appConfig>,
  ) {
    this.keys = deriveVapidKeys(auth.jwtSecret);
    this.contact = app.appUrl.startsWith('https://') ? app.appUrl : FALLBACK_CONTACT;
  }

  get publicKey(): string {
    return this.keys.publicKey;
  }

  subscribe(userId: number, device: PushSubscriptionDto): Promise<void> {
    return this.repo.save(userId, device);
  }

  unsubscribe(userId: number, endpoint: string): Promise<void> {
    return this.repo.remove(userId, endpoint);
  }

  async test(userId: number, endpoint: string): Promise<void> {
    const device = await this.repo.ofDevice(userId, endpoint);
    if (!device) throw new NotFoundException('This device is not signed up for notifications');
    const outcome = await this.send(device, {
      title: 'BookOrbit',
      body: 'Notifications work on this device.',
      url: '/settings/account/notifications',
      tag: 'test',
    });
    if (outcome === 'expired') throw new NotFoundException('This device is not signed up for notifications');
    if (outcome === 'failed') throw new BadGatewayException('The push service did not take the message');
  }

  /** Never throws: the notification is in the app either way. */
  async sendToUsers(userIds: number[], payload: PushPayload): Promise<void> {
    const startedAt = Date.now();
    try {
      const devices = await this.repo.ofUsers(userIds);
      if (devices.length === 0) return;
      const outcomes = await mapWithConcurrency(devices, CONCURRENCY, (device) => this.send(device, payload));
      const count = (outcome: Outcome) => outcomes.filter((other) => other === outcome).length;
      this.logger.log(
        `[push.send] [end] userCount=${userIds.length} durationMs=${Date.now() - startedAt} sent=${count('sent')} expired=${count('expired')} failed=${count('failed')} - push messages sent`,
      );
    } catch (err) {
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.warn(
        `[push.send] [fail] userCount=${userIds.length} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${error}" - push messages not sent`,
      );
    }
  }

  private async send(device: PushSubscriptionRow, payload: PushPayload): Promise<Outcome> {
    const text = JSON.stringify({ ...payload, title: shorten(payload.title), body: payload.body && shorten(payload.body) });
    try {
      await sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, text, {
        vapidDetails: { subject: this.contact, ...this.keys },
        TTL: TTL_SECONDS,
        timeout: TIMEOUT_MS,
      });
      return 'sent';
    } catch (err) {
      const status = err instanceof WebPushError ? err.statusCode : null;
      if (status === 404 || status === 410) {
        await this.repo.removeExpired(device.id);
        return 'expired';
      }
      const error = sanitizeLogValue((err instanceof WebPushError ? err.body : null) || (err instanceof Error ? err.message : String(err)));
      this.logger.warn(
        `[push.device] [fail] userId=${device.userId} subscriptionId=${device.id} status=${status ?? 'none'} errorClass=${err instanceof Error ? err.name : 'Error'} error="${error.slice(0, 200)}" - push service refused the message`,
      );
      return 'failed';
    }
  }
}

function shorten(text: string): string {
  return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH - 3)}...` : text;
}
