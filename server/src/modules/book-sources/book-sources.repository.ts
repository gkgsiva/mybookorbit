import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, notExists, sql, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import type { ContentFilterRules } from '@bookorbit/types';

import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { authors, bookAuthors, bookFiles, bookMetadata, books } from '../../db/schema';

export interface WantedBook {
  bookId: number;
  libraryId: number;
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesIndex: string | null;
}

export interface BookScope {
  libraryId: number;
  contentFilters?: ContentFilterRules;
}

const columns = {
  bookId: books.id,
  libraryId: books.libraryId,
  title: sql<string>`coalesce(${bookMetadata.title}, '')`,
  seriesName: bookMetadata.seriesName,
  seriesIndex: bookMetadata.seriesIndex,
};

@Injectable()
export class BookSourcesRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  private noFile(): SQL {
    return notExists(
      this.db
        .select({ one: sql`1` })
        .from(bookFiles)
        .where(eq(bookFiles.bookId, books.id)),
    );
  }

  private scope({ libraryId, contentFilters }: BookScope): SQL[] {
    return [eq(books.libraryId, libraryId), this.noFile(), ...(contentFilters ? buildContentFilterClauses(contentFilters, this.db) : [])];
  }

  private async withAuthors(rows: Omit<WantedBook, 'authors'>[]): Promise<WantedBook[]> {
    if (rows.length === 0) return [];
    const names = await this.db
      .select({ bookId: bookAuthors.bookId, name: authors.name })
      .from(bookAuthors)
      .innerJoin(authors, eq(authors.id, bookAuthors.authorId))
      .where(
        inArray(
          bookAuthors.bookId,
          rows.map((row) => row.bookId),
        ),
      )
      .orderBy(asc(bookAuthors.displayOrder));
    const byBook = new Map<number, string[]>();
    for (const { bookId, name } of names) byBook.set(bookId, [...(byBook.get(bookId) ?? []), name]);
    return rows.map((row) => ({ ...row, authors: byBook.get(row.bookId) ?? [] }));
  }

  async findBook(bookId: number): Promise<WantedBook | null> {
    const rows = await this.db
      .select(columns)
      .from(books)
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(eq(books.id, bookId))
      .limit(1);
    return (await this.withAuthors(rows))[0] ?? null;
  }

  async page(scope: BookScope, page: number, size: number, q?: string): Promise<{ rows: WantedBook[]; total: number }> {
    const like = q ? `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%` : null;
    const where = and(
      ...this.scope(scope),
      like
        ? sql`(${bookMetadata.title} ilike ${like} or ${bookMetadata.seriesName} ilike ${like} or exists (
            select 1 from ${bookAuthors} join ${authors} on ${authors.id} = ${bookAuthors.authorId}
            where ${bookAuthors.bookId} = ${books.id} and ${authors.name} ilike ${like}))`
        : undefined,
    );
    const from = () => this.db.select(columns).from(books).leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id)).where(where);
    const [rows, [count]] = await Promise.all([
      from()
        .orderBy(asc(bookMetadata.title), asc(books.id))
        .limit(size)
        .offset((page - 1) * size),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(books)
        .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
        .where(where),
    ]);
    return { rows: await this.withAuthors(rows), total: count?.total ?? 0 };
  }

  async hasFile(bookId: number): Promise<boolean> {
    const rows = await this.db.select({ id: bookFiles.id }).from(bookFiles).where(eq(bookFiles.bookId, bookId)).limit(1);
    return rows.length > 0;
  }

  /** Every book without a file, in id order, for matching a whole library in batches. */
  async after(scope: BookScope, afterId: number, limit: number): Promise<WantedBook[]> {
    const rows = await this.db
      .select(columns)
      .from(books)
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(and(...this.scope(scope), gt(books.id, afterId)))
      .orderBy(asc(books.id))
      .limit(limit);
    return this.withAuthors(rows);
  }
}
