import { boolean, integer, jsonb, pgTable, primaryKey, real, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

import type { HardcoverLibraryInclude } from '@bookorbit/types';

import { users } from '../schema/auth';
import { books } from '../schema/books';
import { collections } from '../schema/collections';
import { libraries } from '../schema/libraries';

/** A library built from a Hardcover account. Fork-only (see docs/HARDCOVER_LIBRARY.md). */
export const hardcoverLibraries = pgTable('hcl_libraries', {
  libraryId: integer('library_id')
    .primaryKey()
    .references(() => libraries.id, { onDelete: 'cascade' }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  apiToken: varchar('api_token', { length: 2048 }).notNull(),
  hardcoverUsername: varchar('hardcover_username', { length: 255 }),
  bucketPrefix: varchar('bucket_prefix', { length: 1024 }).notNull().default(''),
  include: jsonb('include').$type<HardcoverLibraryInclude>().notNull(),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  lastSyncError: text('last_sync_error'),
  autoSync: boolean('auto_sync').notNull().default(true),
  autoMatch: boolean('auto_match').notNull().default(true),
  lastAutoMatchAt: timestamp('last_auto_match_at', { withTimezone: true }),
  lastAutoMatchCount: integer('last_auto_match_count'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdateFn(() => new Date()),
});

/** Lists, series and shelves of the account. kind: list, series or status. */
export const hardcoverShelves = pgTable(
  'hcl_shelves',
  {
    id: serial('id').primaryKey(),
    libraryId: integer('library_id')
      .notNull()
      .references(() => hardcoverLibraries.libraryId, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 10 }).notNull(),
    hardcoverId: integer('hardcover_id').notNull(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    /** The BookOrbit collection that mirrors a list or shelf. Series use BookOrbit's own series instead. */
    collectionId: integer('collection_id').references(() => collections.id, { onDelete: 'set null' }),
    syncedAt: timestamp('synced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('hcl_shelves_library_kind_hc_uidx').on(t.libraryId, t.kind, t.hardcoverId)],
);

export const hardcoverShelfBooks = pgTable(
  'hcl_shelf_books',
  {
    shelfId: integer('shelf_id')
      .notNull()
      .references(() => hardcoverShelves.id, { onDelete: 'cascade' }),
    hardcoverBookId: integer('hardcover_book_id').notNull(),
    position: real('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.shelfId, t.hardcoverBookId] })],
);

/** One BookOrbit book per Hardcover book of the library. It has no file until it is matched. */
export const hardcoverLibraryBooks = pgTable(
  'hcl_books',
  {
    id: serial('id').primaryKey(),
    libraryId: integer('library_id')
      .notNull()
      .references(() => hardcoverLibraries.libraryId, { onDelete: 'cascade' }),
    hardcoverBookId: integer('hardcover_book_id').notNull(),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    /** What Hardcover says, kept for matching even after the book's own metadata is edited. */
    title: text('title').notNull(),
    authors: jsonb('authors').$type<string[]>().notNull(),
    seriesName: text('series_name'),
    seriesPosition: varchar('series_position', { length: 20 }),
    /** False until the Hardcover details were written to the book, so an interrupted sync finishes them. */
    detailsApplied: boolean('details_applied').notNull().default(false),
    /** Fingerprint of the Hardcover details last written, so a changed book on Hardcover is written again. */
    detailsHash: varchar('details_hash', { length: 64 }),
    /** The account's reading status of the book on Hardcover (1 want to read, 2 reading, 3 read, 4 paused, 5 did not finish). */
    hcStatus: integer('hc_status'),
    matchedObjectKey: varchar('matched_object_key', { length: 1024 }),
    matchedAt: timestamp('matched_at', { withTimezone: true }),
    matchError: text('match_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('hcl_books_library_hc_uidx').on(t.libraryId, t.hardcoverBookId), uniqueIndex('hcl_books_book_uidx').on(t.bookId)],
);

export type HardcoverLibraryRow = typeof hardcoverLibraries.$inferSelect;
export type NewHardcoverLibraryRow = typeof hardcoverLibraries.$inferInsert;
export type HardcoverShelfRow = typeof hardcoverShelves.$inferSelect;
export type HardcoverLibraryBookRow = typeof hardcoverLibraryBooks.$inferSelect;
