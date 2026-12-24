import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import type { MetadataCandidate } from '@bookorbit/types';

import { books } from './books';
import { collectionHierarchy } from './collection-hierarchy';
import { authors } from './metadata';
import { bookSeries } from './series';
import { libraries } from './libraries';

export const collectionDiscoveries = pgTable(
  'collection_discoveries',
  {
    id: serial('id').primaryKey(),
    collectionId: integer('collection_id')
      .notNull()
      .references(() => collectionHierarchy.collectionId, { onDelete: 'cascade' }),
    authorId: integer('author_id').references(() => authors.id, { onDelete: 'set null' }),
    seriesId: integer('series_id').references(() => bookSeries.id, { onDelete: 'set null' }),
    provider: varchar('provider', { length: 32 }).notNull(),
    providerId: varchar('provider_id', { length: 512 }).notNull(),
    identityKey: varchar('identity_key', { length: 64 }).notNull(),
    candidate: jsonb('candidate').$type<MetadataCandidate>().notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    autoAdded: boolean('auto_added').notNull().default(false),
    discoveredAt: timestamp('discovered_at', { withTimezone: true }).notNull().defaultNow(),
    addedBookId: integer('added_book_id').references(() => books.id, { onDelete: 'set null' }),
    resolutionType: varchar('resolution_type', { length: 20 }).$type<'existing' | 'separate' | 'new'>(),
    resolutionLibraryId: integer('resolution_library_id').references(() => libraries.id, { onDelete: 'set null' }),
    resolutionConflictBookIds: jsonb('resolution_conflict_book_ids').$type<number[]>(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    error: text('error'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdateFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('collection_discoveries_collection_identity_uidx').on(table.collectionId, table.identityKey),
    uniqueIndex('collection_discoveries_collection_provider_uidx').on(table.collectionId, table.provider, table.providerId),
    index('collection_discoveries_collection_status_idx').on(table.collectionId, table.status, table.discoveredAt),
    check('collection_discoveries_status_chk', sql`${table.status} in ('pending', 'added', 'dismissed', 'failed')`),
  ],
);

export type CollectionDiscovery = typeof collectionDiscoveries.$inferSelect;
