import { bigint, boolean, index, integer, pgTable, primaryKey, smallint, text, timestamp, varchar } from 'drizzle-orm/pg-core';

/** Book files elsewhere in the bucket, with the book each one seems to be. Rebuilt from the bucket at any time. */
export const bucketFiles = pgTable(
  'cloud_bucket_files',
  {
    objectKey: varchar('object_key', { length: 1024 }).primaryKey(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** Position of the format in the order of preference; 0 is best. */
    formatRank: smallint('format_rank').notNull(),
    /** Files with the same value are the same book. */
    workId: varchar('work_id', { length: 32 }).notNull(),
    title: varchar('title', { length: 1000 }).notNull(),
    authors: text('authors').array().notNull(),
    seriesName: varchar('series_name', { length: 500 }),
    seriesIndex: varchar('series_index', { length: 20 }),
    isbn: varchar('isbn', { length: 13 }),
    /** The details inside the file have not been read yet; what is here comes from its name. */
    pending: boolean('pending').notNull(),
    /** Title and author come from inside the file rather than from its name. */
    insideFile: boolean('inside_file').notNull().default(false),
    /** The details inside the file agree with its name, or a person corrected them. */
    clear: boolean('clear').notNull().default(false),
    edited: boolean('edited').notNull().default(false),
    hidden: boolean('hidden').notNull().default(false),
    /** Why the last try to make a book of it failed. */
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('cloud_bucket_files_work_id_idx').on(t.workId), index('cloud_bucket_files_pending_idx').on(t.pending)],
);

/** The books a bucket file was used for. No foreign keys: a row whose book is gone is ignored. */
export const bucketFileBooks = pgTable(
  'cloud_bucket_file_books',
  {
    objectKey: varchar('object_key', { length: 1024 }).notNull(),
    bookId: integer('book_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.objectKey, t.bookId] }), index('cloud_bucket_file_books_book_id_idx').on(t.bookId)],
);

export type BucketFileRow = typeof bucketFiles.$inferSelect;
export type NewBucketFileRow = typeof bucketFiles.$inferInsert;
