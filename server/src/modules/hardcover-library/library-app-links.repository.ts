import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import * as schema from '../../db/schema';

export interface LibraryAppFile {
  hardcoverBookId: number;
  key: string;
  size: number;
}

const CHECK_TTL_MS = 10 * 60_000;
const BATCH = 1000;

/**
 * Reads, and never writes, the Library app's own record of which S3 file belongs to which Hardcover
 * book: its `downloads` table (book_id is the Hardcover book id) in the Postgres database the two
 * apps share. Siva approved this read-only use on 2026-12-17. When the table is not there (another
 * database, or the Library app is gone), every lookup finds nothing.
 */
@Injectable()
export class LibraryAppLinksRepository {
  private readonly logger = new Logger(LibraryAppLinksRepository.name);
  private checked: { at: number; schema: string | null } | null = null;

  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  /**
   * The schema of the Library app's downloads table: the one (public first) whose `downloads` table
   * has the columns the Library app writes. Found once per 10 minutes; null when there is none.
   */
  private async schema(): Promise<string | null> {
    if (this.checked && Date.now() - this.checked.at < CHECK_TTL_MS) return this.checked.schema;
    let schema: string | null;
    try {
      const result = await this.db.execute(sql`
        select table_schema
        from information_schema.columns
        where table_name = 'downloads' and column_name in ('book_id', 'storage', 'key', 'superseded', 'is_default', 'ext')
        group by table_schema
        having count(distinct column_name) = 6
        order by (table_schema = 'public') desc, table_schema
        limit 1
      `);
      schema = (result.rows[0] as { table_schema?: string } | undefined)?.table_schema ?? null;
    } catch {
      schema = null;
    }
    this.checked = { at: Date.now(), schema };
    return schema;
  }

  /**
   * The Library app's S3 file for each of these Hardcover books that has one: its default file, else
   * an EPUB, else the oldest. Files it set aside for a converted copy are left out.
   */
  async filesFor(hardcoverBookIds: number[]): Promise<Map<number, LibraryAppFile>> {
    const out = new Map<number, LibraryAppFile>();
    const ids = [...new Set(hardcoverBookIds)];
    const schema = ids.length === 0 ? null : await this.schema();
    if (!schema) return out;
    try {
      for (let i = 0; i < ids.length; i += BATCH) {
        const batch = ids.slice(i, i + BATCH);
        const result = await this.db.execute(sql`
          select distinct on (book_id) book_id, key, coalesce(size, 0) as size
          from ${sql.identifier(schema)}.downloads
          where storage = 's3'
            and key is not null
            and book_id = any(${`{${batch.join(',')}}`}::int[])
            and coalesce(superseded, 0) = 0
          order by book_id, coalesce(is_default, 0) desc, (lower(coalesce(ext, '')) = 'epub') desc, id
        `);
        for (const row of result.rows as { book_id: number; key: string; size: number | string }[]) {
          out.set(Number(row.book_id), { hardcoverBookId: Number(row.book_id), key: row.key, size: Number(row.size) });
        }
      }
    } catch (err) {
      this.logger.warn(
        `[hardcover_library.library_app_links] [fail] bookCount=${ids.length} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - reading the Library app's files failed`,
      );
    }
    return out;
  }
}
