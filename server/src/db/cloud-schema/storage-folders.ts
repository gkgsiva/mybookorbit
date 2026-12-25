import { boolean, index, integer, pgTable, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

// No foreign keys on purpose: these rows have to outlive the library or book for as long as its
// folder in object storage is still there to clean up, or to keep a kept folder's name taken.
export const libraryStorageFolders = pgTable(
  'cloud_library_folders',
  {
    libraryId: integer('library_id').primaryKey(),
    folderName: varchar('folder_name', { length: 255 }).notNull(),
    /** Set just before the library is deleted, when its files should go too. */
    deleteFiles: boolean('delete_files').notNull().default(false),
    /** Null until the folder exists in object storage. */
    folderCreatedAt: timestamp('folder_created_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('cloud_library_folders_folder_name_uidx').on(t.folderName)],
);

export const bookStorageFolders = pgTable(
  'cloud_book_folders',
  {
    bookId: integer('book_id').primaryKey(),
    libraryId: integer('library_id').notNull(),
    folderName: varchar('folder_name', { length: 255 }).notNull(),
    /** Null until the folder exists in object storage. */
    folderCreatedAt: timestamp('folder_created_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('cloud_book_folders_library_folder_uidx').on(t.libraryId, t.folderName),
    index('cloud_book_folders_folder_created_at_idx').on(t.folderCreatedAt),
  ],
);

export type LibraryStorageFolder = typeof libraryStorageFolders.$inferSelect;
export type BookStorageFolder = typeof bookStorageFolders.$inferSelect;
