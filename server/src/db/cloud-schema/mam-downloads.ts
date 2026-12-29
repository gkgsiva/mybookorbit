import { integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';

/**
 * Torrents the MyAnonamouse helper is fetching, at most one per book. A row goes away when its file is
 * in the book; one that failed stays, with the reason, until it is dismissed or tried again.
 */
export const mamDownloads = pgTable(
  'cloud_mam_downloads',
  {
    /** Also names the request, the answer and the file in the bucket. */
    id: uuid('id').primaryKey(),
    /** No foreign key: a download whose book is gone fails and says so. */
    bookId: integer('book_id').notNull(),
    /** Who asked for it; the file is added in their name. */
    userId: integer('user_id').notNull(),
    torrentId: integer('torrent_id').notNull(),
    title: varchar('title', { length: 500 }).notNull(),
    /** Null while it is under way. */
    error: text('error'),
    /** When the user was told that they have to choose a file. */
    askedAt: timestamp('asked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('cloud_mam_downloads_book_id_uidx').on(t.bookId)],
);

export type MamDownloadRow = typeof mamDownloads.$inferSelect;
export type NewMamDownloadRow = typeof mamDownloads.$inferInsert;
