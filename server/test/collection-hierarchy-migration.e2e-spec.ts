import { randomUUID } from 'crypto';
import { readFile, readdir } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { Client } from 'pg';

import { installPostgresExtensions } from '../src/scripts/postgres-extensions';

const MIGRATIONS_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');
const MIGRATION = '0190_add_collection_hierarchy.sql';

function escapeIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

async function applyMigrations(client: Client, filenames: string[]): Promise<void> {
  for (const filename of filenames) {
    await client.query(await readFile(join(MIGRATIONS_DIRECTORY, filename), 'utf8'));
  }
}

describe('Collection hierarchy migration compatibility (e2e)', { timeout: 60_000 }, () => {
  it('preserves memberships and assignment intent across representative collections', async () => {
    const baseUrl = new URL(process.env.DATABASE_URL!);
    const databaseName = `collection_hierarchy_${randomUUID().replace(/-/g, '').slice(0, 12)}_e2e`;
    const targetUrl = new URL(baseUrl);
    targetUrl.pathname = `/${databaseName}`;
    const adminUrl = new URL(baseUrl);
    adminUrl.pathname = '/postgres';

    const admin = new Client({ connectionString: adminUrl.toString() });
    let target: Client | undefined;
    await admin.connect();

    try {
      await admin.query(`CREATE DATABASE ${escapeIdentifier(databaseName)}`);
      target = new Client({ connectionString: targetUrl.toString() });
      await target.connect();
      await installPostgresExtensions(target);

      const migrationFiles = (await readdir(MIGRATIONS_DIRECTORY)).filter((filename) => filename.endsWith('.sql')).sort();
      await applyMigrations(
        target,
        migrationFiles.filter((filename) => filename < MIGRATION),
      );

      await target.query(`
        INSERT INTO users (id, username, name, password_hash, is_superuser, active)
        VALUES (1, 'owner', 'Owner', 'fixture', false, true);

        INSERT INTO libraries (id, name) VALUES
          (1, 'Fiction'),
          (2, 'Comics');

        INSERT INTO library_folders (id, library_id, path) VALUES
          (1, 1, '/fixtures/fiction'),
          (2, 2, '/fixtures/comics');

        INSERT INTO books (id, library_id, library_folder_id, folder_path)
        VALUES
          (1, 1, 1, '/fixtures/fiction/one'),
          (2, 1, 1, '/fixtures/fiction/two'),
          (3, 2, 2, '/fixtures/comics/three');

        INSERT INTO collections (id, user_id, name, is_public)
        VALUES
          (1, 1, 'One Library', false),
          (2, 1, 'Empty', false),
          (3, 1, 'Ambiguous', false),
          (4, 1, 'Public Shared', true);

        INSERT INTO collection_books (collection_id, book_id) VALUES
          (1, 1),
          (1, 2),
          (3, 1),
          (3, 3),
          (4, 2);
      `);

      const migration = await readFile(join(MIGRATIONS_DIRECTORY, MIGRATION), 'utf8');
      await target.query(migration);

      const memberships = await target.query<{ collectionId: number; bookId: number }>(`
        SELECT collection_id AS "collectionId", book_id AS "bookId"
        FROM collection_books
        ORDER BY collection_id, book_id
      `);
      expect(memberships.rows).toEqual([
        { collectionId: 1, bookId: 1 },
        { collectionId: 1, bookId: 2 },
        { collectionId: 3, bookId: 1 },
        { collectionId: 3, bookId: 3 },
        { collectionId: 4, bookId: 2 },
      ]);

      const hierarchy = await target.query<{
        collectionId: number;
        libraryId: number | null;
        legacyAssignmentRequired: boolean;
        isPublic: boolean;
      }>(`
        SELECT
          collection_hierarchy.collection_id AS "collectionId",
          collection_hierarchy.library_id AS "libraryId",
          collection_hierarchy.legacy_assignment_required AS "legacyAssignmentRequired",
          collections.is_public AS "isPublic"
        FROM collection_hierarchy
        INNER JOIN collections ON collections.id = collection_hierarchy.collection_id
        ORDER BY collection_hierarchy.collection_id
      `);
      expect(hierarchy.rows).toEqual([
        { collectionId: 1, libraryId: 1, legacyAssignmentRequired: false, isPublic: false },
        { collectionId: 2, libraryId: null, legacyAssignmentRequired: true, isPublic: false },
        { collectionId: 3, libraryId: null, legacyAssignmentRequired: true, isPublic: false },
        { collectionId: 4, libraryId: 1, legacyAssignmentRequired: false, isPublic: true },
      ]);

      const publicMembership = await target.query<{ collectionId: number; membershipCount: string }>(`
        SELECT collection_id AS "collectionId", count(*)::text AS "membershipCount"
        FROM collection_books
        WHERE collection_id = 4
        GROUP BY collection_id
      `);
      expect(publicMembership.rows).toEqual([{ collectionId: 4, membershipCount: '1' }]);
    } finally {
      await target?.end();
      await admin.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(databaseName)} WITH (FORCE)`);
      await admin.end();
    }
  });
});
