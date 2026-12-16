import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

// No foreign key to book_files on purpose: when upstream deletes a file row, this row has to survive
// long enough for the orphan sweep to delete the S3 object it points at.
export const bookFileObjects = pgTable(
  'cloud_book_file_objects',
  {
    bookFileId: integer('book_file_id').primaryKey(),
    objectKey: varchar('object_key', { length: 1024 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    sourceMtimeMs: bigint('source_mtime_ms', { mode: 'number' }).notNull(),
    sha256: varchar('sha256', { length: 64 }).notNull(),
    etag: varchar('etag', { length: 128 }),
    contentType: varchar('content_type', { length: 255 }),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('cloud_book_file_objects_object_key_uidx').on(t.objectKey),
    index('cloud_book_file_objects_sha256_idx').on(t.sha256),
    check('cloud_book_file_objects_size_nonnegative_chk', sql`${t.sizeBytes} >= 0`),
  ],
);

export type BookFileObject = typeof bookFileObjects.$inferSelect;
export type NewBookFileObject = typeof bookFileObjects.$inferInsert;
