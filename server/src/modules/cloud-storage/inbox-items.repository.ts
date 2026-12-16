import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import { inboxItems, type InboxItem } from '../../db/cloud-schema';
import * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type InboxItemStatus = 'pending' | 'processing' | 'imported' | 'duplicate' | 'failed';

@Injectable()
export class InboxItemsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The row for this exact object version, created on first sight. */
  async claim(libraryId: number, objectKey: string, etag: string, sizeBytes: number): Promise<InboxItem> {
    await this.db.insert(inboxItems).values({ libraryId, objectKey, etag, sizeBytes }).onConflictDoNothing();
    const [row] = await this.db
      .select()
      .from(inboxItems)
      .where(and(eq(inboxItems.objectKey, objectKey), eq(inboxItems.etag, etag)))
      .limit(1);
    return row;
  }

  /** Keys (as "key etag") of object versions that need no further attempt: imported, duplicate or out of retries. */
  async settledVersions(objectKeys: string[], maxAttempts: number): Promise<Set<string>> {
    if (objectKeys.length === 0) return new Set();
    const rows = await this.db
      .select({ objectKey: inboxItems.objectKey, etag: inboxItems.etag, status: inboxItems.status, attempts: inboxItems.attempts })
      .from(inboxItems)
      .where(inArray(inboxItems.objectKey, objectKeys));
    return new Set(
      rows
        .filter((row) => row.status === 'imported' || row.status === 'duplicate' || (row.status === 'failed' && row.attempts >= maxAttempts))
        .map((row) => `${row.objectKey} ${row.etag}`),
    );
  }

  async markProcessing(id: number): Promise<void> {
    await this.db
      .update(inboxItems)
      .set({ status: 'processing', attempts: sql`${inboxItems.attempts} + 1`, error: null })
      .where(eq(inboxItems.id, id));
  }

  async finish(id: number, status: InboxItemStatus, fields: { bookId?: number | null; error?: string | null } = {}): Promise<void> {
    await this.db
      .update(inboxItems)
      .set({ status, bookId: fields.bookId ?? null, error: fields.error ?? null })
      .where(eq(inboxItems.id, id));
  }

  async countsByStatus(): Promise<Record<string, number>> {
    const rows = await this.db
      .select({ status: inboxItems.status, count: sql<number>`count(*)::int` })
      .from(inboxItems)
      .groupBy(inboxItems.status);
    return Object.fromEntries(rows.map((row) => [row.status, row.count]));
  }
}
