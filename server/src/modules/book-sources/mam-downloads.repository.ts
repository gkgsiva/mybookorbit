import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import { mamDownloads, type MamDownloadRow, type NewMamDownloadRow } from '../../db/cloud-schema';
import * as schema from '../../db/schema';

@Injectable()
export class MamDownloadsRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  /** Takes the place of a failed download of the same book. Returns null when one is under way. */
  async start(row: NewMamDownloadRow): Promise<MamDownloadRow | null> {
    const { id, userId, torrentId, title } = row;
    const [started] = await this.db
      .insert(mamDownloads)
      .values(row)
      .onConflictDoUpdate({
        target: mamDownloads.bookId,
        set: { id, userId, torrentId, title, error: null, askedAt: null, createdAt: new Date() },
        setWhere: isNotNull(mamDownloads.error),
      })
      .returning();
    return started ?? null;
  }

  async ofBook(bookId: number): Promise<MamDownloadRow | null> {
    const [row] = await this.db.select().from(mamDownloads).where(eq(mamDownloads.bookId, bookId)).limit(1);
    return row ?? null;
  }

  underWay(limit: number): Promise<MamDownloadRow[]> {
    return this.db.select().from(mamDownloads).where(isNull(mamDownloads.error)).orderBy(asc(mamDownloads.createdAt)).limit(limit);
  }

  /** False when it had failed already or is gone. */
  async fail(id: string, error: string): Promise<boolean> {
    const result = await this.db
      .update(mamDownloads)
      .set({ error })
      .where(and(eq(mamDownloads.id, id), isNull(mamDownloads.error)));
    return (result.rowCount ?? 0) > 0;
  }

  /** True only the first time. */
  async markAsked(id: string): Promise<boolean> {
    const result = await this.db
      .update(mamDownloads)
      .set({ askedAt: new Date() })
      .where(and(eq(mamDownloads.id, id), isNull(mamDownloads.askedAt)));
    return (result.rowCount ?? 0) > 0;
  }

  async remove(id: string): Promise<void> {
    await this.db.delete(mamDownloads).where(eq(mamDownloads.id, id));
  }
}
