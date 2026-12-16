import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

export const inboxItems = pgTable(
  'cloud_inbox_items',
  {
    id: serial('id').primaryKey(),
    libraryId: integer('library_id').notNull(),
    objectKey: varchar('object_key', { length: 1024 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    etag: varchar('etag', { length: 128 }),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    bookId: integer('book_id'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex('cloud_inbox_items_object_key_etag_uidx').on(t.objectKey, t.etag),
    index('cloud_inbox_items_library_status_idx').on(t.libraryId, t.status),
    check('cloud_inbox_items_status_chk', sql`${t.status} in ('pending', 'processing', 'imported', 'duplicate', 'failed')`),
  ],
);

export type InboxItem = typeof inboxItems.$inferSelect;
export type NewInboxItem = typeof inboxItems.$inferInsert;
