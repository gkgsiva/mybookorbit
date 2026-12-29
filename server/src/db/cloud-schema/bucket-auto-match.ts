import { index, integer, pgTable, primaryKey, smallint, text, timestamp, varchar } from 'drizzle-orm/pg-core';

/** Libraries whose books without a file are matched with the bucket every night. No row means off. */
export const bucketAutoMatchLibraries = pgTable('cloud_bucket_auto_match_libraries', {
  /** No foreign key: a row whose library is gone is ignored. */
  libraryId: integer('library_id').primaryKey(),
  /** Who turned it on; the files are added in their name. */
  userId: integer('user_id').notNull(),
  /** When a check last ran to its end. One a restart cut short does not count, and is done again. */
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  /** Why the last check failed. */
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** What the nightly checks added or tried to add. */
export const bucketAutoMatches = pgTable(
  'cloud_bucket_auto_matches',
  {
    objectKey: varchar('object_key', { length: 1024 }).notNull(),
    bookId: integer('book_id').notNull(),
    libraryId: integer('library_id').notNull(),
    /** Counted before the file is copied, so a file that ends the server is not tried forever. */
    attempts: smallint('attempts').notNull().default(0),
    addedAt: timestamp('added_at', { withTimezone: true }),
    error: text('error'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.objectKey, t.bookId] }), index('cloud_bucket_auto_matches_library_updated_idx').on(t.libraryId, t.updatedAt)],
);

export type BucketAutoMatchLibrary = typeof bucketAutoMatchLibraries.$inferSelect;
