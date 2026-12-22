import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';

import { authors } from './metadata';
import { libraries } from './libraries';
import { collections } from './collections';
import { bookSeries } from './series';

export const collectionTypes = ['custom', 'author', 'series'] as const;
export type CollectionType = (typeof collectionTypes)[number];

export const collectionHierarchy = pgTable(
  'collection_hierarchy',
  {
    collectionId: integer('collection_id')
      .primaryKey()
      .references(() => collections.id, { onDelete: 'cascade' }),
    libraryId: integer('library_id').references(() => libraries.id, { onDelete: 'restrict' }),
    type: varchar('type', { length: 10 }).$type<CollectionType>().notNull().default('custom'),
    authorId: integer('author_id').references(() => authors.id, { onDelete: 'set null' }),
    seriesId: integer('series_id').references(() => bookSeries.id, { onDelete: 'set null' }),
    legacyAssignmentRequired: boolean('legacy_assignment_required').notNull().default(false),
    followingEnabled: boolean('following_enabled').notNull().default(false),
    autoAddEnabled: boolean('auto_add_enabled').notNull().default(false),
    lastDiscoveryAt: timestamp('last_discovery_at', { withTimezone: true }),
    nextDiscoveryAt: timestamp('next_discovery_at', { withTimezone: true }),
    lastDiscoveryStatus: varchar('last_discovery_status', { length: 20 }).$type<'complete' | 'partial' | 'failed'>(),
    lastDiscoveryError: text('last_discovery_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (table) => [
    index('collection_hierarchy_library_id_idx').on(table.libraryId),
    index('collection_hierarchy_author_id_idx').on(table.authorId),
    index('collection_hierarchy_series_id_idx').on(table.seriesId),
    check('collection_hierarchy_type_chk', sql`${table.type} in ('custom', 'author', 'series')`),
  ],
);
