import { randomUUID } from 'crypto';
import { readFile, readdir } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { Client } from 'pg';

import { installPostgresExtensions } from '../src/scripts/postgres-extensions';

const MIGRATIONS_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');
const MIGRATION = '0193_collection_discovery_auto_added.sql';

function escapeIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

describe('Collection following migration compatibility (e2e)', { timeout: 60_000 }, () => {
  it.skipIf(process.env.BOOKORBIT_RUN_MIGRATION_E2E !== '1' || !process.env.DATABASE_URL)(
    'preserves metadata-only and file-backed book locations',
    async () => {
      const baseUrl = new URL(process.env.DATABASE_URL!);
      const databaseName = `collection_following_${randomUUID().replace(/-/g, '').slice(0, 12)}_e2e`;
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
        for (const filename of migrationFiles.filter((entry) => entry < MIGRATION)) {
          await target.query(await readFile(join(MIGRATIONS_DIRECTORY, filename), 'utf8'));
        }

        await target.query(`
        INSERT INTO users (id, username, name, password_hash, is_superuser, active)
        VALUES (1, 'owner', 'Owner', 'fixture', false, true);
        INSERT INTO libraries (id, name) VALUES (1, 'Fiction');
        INSERT INTO library_folders (id, library_id, path) VALUES (1, 1, '/fixtures/fiction');
        INSERT INTO books (id, library_id, library_folder_id, folder_path)
        VALUES
          (1, 1, 1, '/fixtures/fiction/file-backed'),
          (2, 1, NULL, NULL);
      `);

        await target.query(await readFile(join(MIGRATIONS_DIRECTORY, MIGRATION), 'utf8'));

        const locations = await target.query<{ id: number; libraryFolderId: number | null; folderPath: string | null }>(`
        SELECT id, library_folder_id AS "libraryFolderId", folder_path AS "folderPath"
        FROM books
        ORDER BY id
      `);
        expect(locations.rows).toEqual([
          { id: 1, libraryFolderId: 1, folderPath: '/fixtures/fiction/file-backed' },
          { id: 2, libraryFolderId: null, folderPath: null },
        ]);

        const nullability = await target.query<{ columnName: string; isNullable: string }>(`
        SELECT column_name AS "columnName", is_nullable AS "isNullable"
        FROM information_schema.columns
        WHERE table_name = 'books' AND column_name IN ('library_folder_id', 'folder_path')
        ORDER BY column_name
      `);
        expect(nullability.rows).toEqual([
          { columnName: 'folder_path', isNullable: 'YES' },
          { columnName: 'library_folder_id', isNullable: 'YES' },
        ]);
      } finally {
        await target?.end();
        await admin.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(databaseName)} WITH (FORCE)`);
        await admin.end();
      }
    },
  );
});
