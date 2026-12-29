import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, exists, inArray, notExists, notInArray, or } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Permission } from '@bookorbit/types';

import { DB } from '../../db';
import { pushSubscriptions, type PushSubscriptionRow } from '../../db/cloud-schema';
import * as schema from '../../db/schema';
import { userPermissions, users } from '../../db/schema';

const MAX_DEVICES_PER_USER = 20;

@Injectable()
export class PushRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  /** A device belongs to whoever used the app on it last. */
  async save(userId: number, device: Pick<PushSubscriptionRow, 'endpoint' | 'p256dh' | 'auth'>): Promise<void> {
    const { endpoint, p256dh, auth } = device;
    const seenAt = new Date();
    await this.db
      .insert(pushSubscriptions)
      .values({ userId, endpoint, p256dh, auth, seenAt })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh, auth, seenAt } });
    const newest = this.db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId))
      .orderBy(desc(pushSubscriptions.seenAt), desc(pushSubscriptions.id))
      .limit(MAX_DEVICES_PER_USER);
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), notInArray(pushSubscriptions.id, newest)));
  }

  async remove(userId: number, endpoint: string): Promise<void> {
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  async removeExpired(id: number): Promise<void> {
    await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
  }

  /** Devices of those users who may still see notifications. */
  ofUsers(userIds: number[]): Promise<PushSubscriptionRow[]> {
    const holds = (permission: Permission) =>
      this.db
        .select({ id: userPermissions.userId })
        .from(userPermissions)
        .where(and(eq(userPermissions.userId, users.id), eq(userPermissions.permissionName, permission)));
    const allowed = this.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, userIds),
          eq(users.active, true),
          or(eq(users.isSuperuser, true), exists(holds(Permission.NotificationAccess))),
          notExists(holds(Permission.DemoRestricted)),
        ),
      );
    return this.db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, allowed));
  }

  async ofDevice(userId: number, endpoint: string): Promise<PushSubscriptionRow | null> {
    const [row] = await this.db
      .select()
      .from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
      .limit(1);
    return row ?? null;
  }
}
