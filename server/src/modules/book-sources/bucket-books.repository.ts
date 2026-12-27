import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import type { BucketBookCounts, BucketBookFilter } from '@bookorbit/types';

import { chunk } from '../../common/utils/batch.utils';
import { DB } from '../../db';
import { bucketFileBooks, bucketFiles, type BucketFileRow, type NewBucketFileRow } from '../../db/cloud-schema';
import * as schema from '../../db/schema';
import { authors, bookAuthors, bookFiles, bookMetadata, books, libraries } from '../../db/schema';

const WRITE_BATCH = 500;

export type BucketFileDetails = Pick<
  BucketFileRow,
  'workId' | 'title' | 'authors' | 'seriesName' | 'seriesIndex' | 'isbn' | 'insideFile' | 'clear' | 'pending'
>;

export interface StoredBookDetails {
  title: string | null;
  seriesName: string | null;
  seriesIndex: string | null;
  authors: string[];
}

interface WorkQuery {
  libraryId: number;
  show: BucketBookFilter;
  q?: string;
}

const WORK_CONDITIONS: Record<BucketBookFilter, SQL> = {
  all: sql`not hidden`,
  clear: sql`not hidden and clear`,
  check: sql`not hidden and not clear`,
  hidden: sql`hidden`,
};

@Injectable()
export class BucketBooksRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async knownSizes(): Promise<Map<string, number>> {
    const rows = await this.db.select({ key: bucketFiles.objectKey, size: bucketFiles.sizeBytes }).from(bucketFiles);
    return new Map(rows.map((row) => [row.key, row.size]));
  }

  /** Adds files, and starts over with one whose contents changed. */
  async save(rows: NewBucketFileRow[]): Promise<void> {
    for (const batch of chunk(rows, WRITE_BATCH)) {
      await this.db
        .insert(bucketFiles)
        .values(batch)
        .onConflictDoUpdate({
          target: bucketFiles.objectKey,
          set: {
            sizeBytes: sql`excluded.size_bytes`,
            workId: sql`excluded.work_id`,
            title: sql`excluded.title`,
            authors: sql`excluded.authors`,
            seriesName: sql`excluded.series_name`,
            seriesIndex: sql`excluded.series_index`,
            isbn: null,
            pending: sql`excluded.pending`,
            insideFile: false,
            clear: false,
            edited: false,
            error: null,
          },
        });
    }
  }

  async forget(keys: string[]): Promise<void> {
    for (const batch of chunk(keys, WRITE_BATCH)) await this.db.delete(bucketFiles).where(inArray(bucketFiles.objectKey, batch));
  }

  async countPending(): Promise<number> {
    return this.db.$count(bucketFiles, eq(bucketFiles.pending, true));
  }

  pendingAfter(key: string, limit: number): Promise<BucketFileRow[]> {
    return this.db
      .select()
      .from(bucketFiles)
      .where(and(eq(bucketFiles.pending, true), gt(bucketFiles.objectKey, key)))
      .orderBy(asc(bucketFiles.objectKey))
      .limit(limit);
  }

  /** Files that say nothing about themselves, so only their name tells what they are. */
  namedAfter(key: string, limit: number): Promise<BucketFileRow[]> {
    return this.db
      .select()
      .from(bucketFiles)
      .where(and(eq(bucketFiles.pending, false), eq(bucketFiles.insideFile, false), eq(bucketFiles.edited, false), gt(bucketFiles.objectKey, key)))
      .orderBy(asc(bucketFiles.objectKey))
      .limit(limit);
  }

  /** A person's correction made in the meantime wins. */
  async setDetails(key: string, details: BucketFileDetails): Promise<void> {
    await this.db
      .update(bucketFiles)
      .set(details)
      .where(and(eq(bucketFiles.objectKey, key), eq(bucketFiles.edited, false)));
  }

  async clearAuthors(): Promise<string[]> {
    const { rows } = await this.db.execute<{ name: string }>(
      sql`select distinct unnest(${bucketFiles.authors}) as name from ${bucketFiles} where ${bucketFiles.clear}`,
    );
    return rows.map((row) => row.name);
  }

  /**
   * Books the files stand for, leaving out those a book of this library was made from. The best file
   * comes first: one with clear details, then the preferred format.
   */
  private works({ libraryId, q }: Omit<WorkQuery, 'show'>): SQL {
    const like = q ? `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%` : null;
    return sql`(
      select f.work_id, bool_or(f.clear) as clear, bool_and(f.hidden) as hidden,
        (array_agg(f.title order by f.clear desc, f.format_rank, f.object_key))[1] as title
      from ${bucketFiles} f
      where not exists (
        select 1 from ${bucketFiles} s
        join ${bucketFileBooks} u on u.object_key = s.object_key
        join ${books} b on b.id = u.book_id
        where s.work_id = f.work_id and b.library_id = ${libraryId})
      group by f.work_id
      ${like ? sql`having bool_or(f.title ilike ${like} or f.object_key ilike ${like} or f.series_name ilike ${like} or array_to_string(f.authors, ' ') ilike ${like})` : sql``}
    ) w`;
  }

  async page(query: WorkQuery, page: number, size: number): Promise<{ workIds: string[]; total: number }> {
    const from = sql`from ${this.works(query)} where ${WORK_CONDITIONS[query.show]}`;
    const [ids, count] = await Promise.all([
      this.db.execute<{ work_id: string }>(sql`select work_id ${from} order by lower(title), work_id limit ${size} offset ${(page - 1) * size}`),
      this.db.execute<{ total: number }>(sql`select count(*)::int as total ${from}`),
    ]);
    return { workIds: ids.rows.map((row) => row.work_id), total: count.rows[0]?.total ?? 0 };
  }

  async counts(libraryId: number): Promise<BucketBookCounts> {
    const { rows } = await this.db.execute<{ clear: number; check: number; hidden: number }>(sql`
      select count(*) filter (where ${WORK_CONDITIONS.clear})::int as clear,
        count(*) filter (where ${WORK_CONDITIONS.check})::int as "check",
        count(*) filter (where ${WORK_CONDITIONS.hidden})::int as hidden
      from ${this.works({ libraryId })}`);
    return rows[0] ?? { clear: 0, check: 0, hidden: 0 };
  }

  async clearWorksAfter(libraryId: number, workId: string, limit: number): Promise<string[]> {
    const { rows } = await this.db.execute<{ work_id: string }>(sql`
      select work_id from ${this.works({ libraryId })}
      where ${WORK_CONDITIONS.clear} and work_id > ${workId} order by work_id limit ${limit}`);
    return rows.map((row) => row.work_id);
  }

  /** The files of each book, best first. */
  async filesOf(workIds: string[]): Promise<Map<string, BucketFileRow[]>> {
    const byWork = new Map<string, BucketFileRow[]>();
    if (workIds.length === 0) return byWork;
    const rows = await this.db
      .select()
      .from(bucketFiles)
      .where(inArray(bucketFiles.workId, workIds))
      .orderBy(sql`${bucketFiles.clear} desc`, asc(bucketFiles.formatRank), asc(bucketFiles.objectKey));
    for (const row of rows) {
      const files = byWork.get(row.workId);
      if (files) files.push(row);
      else byWork.set(row.workId, [row]);
    }
    return byWork;
  }

  async edit(workId: string, details: Pick<BucketFileRow, 'workId' | 'title' | 'authors' | 'seriesName' | 'seriesIndex'>): Promise<boolean> {
    const rows = await this.db
      .update(bucketFiles)
      .set({ ...details, isbn: null, clear: true, edited: true, pending: false, error: null })
      .where(eq(bucketFiles.workId, workId))
      .returning({ key: bucketFiles.objectKey });
    return rows.length > 0;
  }

  async setHidden(workIds: string[], hidden: boolean): Promise<void> {
    await this.db.update(bucketFiles).set({ hidden }).where(inArray(bucketFiles.workId, workIds));
  }

  async setError(workId: string, error: string | null): Promise<void> {
    await this.db.update(bucketFiles).set({ error }).where(eq(bucketFiles.workId, workId));
  }

  async recordUse(objectKey: string, bookId: number): Promise<void> {
    await this.db.insert(bucketFileBooks).values({ objectKey, bookId }).onConflictDoNothing();
  }

  async forgetUsesOfDeletedBooks(): Promise<void> {
    await this.db.delete(bucketFileBooks).where(sql`not exists (select 1 from ${books} where ${books.id} = ${bucketFileBooks.bookId})`);
  }

  async allowedFormats(libraryId: number): Promise<string[]> {
    const [row] = await this.db.select({ formats: libraries.allowedFormats }).from(libraries).where(eq(libraries.id, libraryId)).limit(1);
    return row?.formats ?? [];
  }

  async bookWithFile(libraryId: number, fileHash: string): Promise<number | null> {
    const [row] = await this.db
      .select({ bookId: bookFiles.bookId })
      .from(bookFiles)
      .innerJoin(books, eq(books.id, bookFiles.bookId))
      .where(and(eq(books.libraryId, libraryId), eq(bookFiles.fileHash, fileHash)))
      .limit(1);
    return row?.bookId ?? null;
  }

  async bookDetails(bookId: number): Promise<StoredBookDetails | null> {
    const [row] = await this.db
      .select({ title: bookMetadata.title, seriesName: bookMetadata.seriesName, seriesIndex: bookMetadata.seriesIndex })
      .from(bookMetadata)
      .where(eq(bookMetadata.bookId, bookId))
      .limit(1);
    if (!row) return null;
    const names = await this.db
      .select({ name: authors.name })
      .from(bookAuthors)
      .innerJoin(authors, eq(authors.id, bookAuthors.authorId))
      .where(eq(bookAuthors.bookId, bookId))
      .orderBy(asc(bookAuthors.displayOrder));
    return { ...row, authors: names.map(({ name }) => name) };
  }
}
