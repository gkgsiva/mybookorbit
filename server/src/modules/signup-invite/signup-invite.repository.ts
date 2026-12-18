import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import { signupInviteLinks, signupRequests, type SignupInviteLinkRow } from '../../db/cloud-schema';
import * as schema from '../../db/schema';
import type { RegisterTx } from './register-options';

type Db = NodePgDatabase<typeof schema>;

const LINK_ID = 1;

@Injectable()
export class SignupInviteRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findLink(): Promise<SignupInviteLinkRow | null> {
    const [row] = await this.db.select().from(signupInviteLinks).where(eq(signupInviteLinks.id, LINK_ID)).limit(1);
    return row ?? null;
  }

  async saveLink(token: string, createdByUserId: number): Promise<SignupInviteLinkRow> {
    const values = { id: LINK_ID, token, createdByUserId, createdAt: new Date() };
    const [row] = await this.db
      .insert(signupInviteLinks)
      .values(values)
      .onConflictDoUpdate({ target: signupInviteLinks.id, set: { token, createdByUserId, createdAt: values.createdAt } })
      .returning();
    return row;
  }

  async deleteLink(): Promise<void> {
    await this.db.delete(signupInviteLinks).where(eq(signupInviteLinks.id, LINK_ID));
  }

  async addRequest(tx: RegisterTx, userId: number): Promise<void> {
    await tx.insert(signupRequests).values({ userId }).onConflictDoNothing();
  }

  async isPending(userId: number): Promise<boolean> {
    const [row] = await this.db
      .select({ userId: signupRequests.userId })
      .from(signupRequests)
      .innerJoin(schema.users, eq(schema.users.id, signupRequests.userId))
      .where(and(eq(signupRequests.userId, userId), eq(schema.users.active, false)))
      .limit(1);
    return !!row;
  }

  async removeRequest(userId: number): Promise<void> {
    await this.db.delete(signupRequests).where(eq(signupRequests.userId, userId));
  }

  /** An admin may also activate a pending account from its user page; such rows are no longer requests. */
  async dropActivated(): Promise<number> {
    const result = await this.db.execute(sql`delete from ${signupRequests} r using ${schema.users} u where u.id = r.user_id and u.active = true`);
    return result.rowCount ?? 0;
  }

  async listPending(limit: number) {
    const pending = eq(schema.users.active, false);
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          userId: signupRequests.userId,
          username: schema.users.username,
          name: schema.users.name,
          email: schema.users.email,
          requestedAt: signupRequests.createdAt,
        })
        .from(signupRequests)
        .innerJoin(schema.users, eq(schema.users.id, signupRequests.userId))
        .where(pending)
        .orderBy(desc(signupRequests.createdAt))
        .limit(limit),
      this.db.select({ total: count() }).from(signupRequests).innerJoin(schema.users, eq(schema.users.id, signupRequests.userId)).where(pending),
    ]);
    return { items, total };
  }
}
