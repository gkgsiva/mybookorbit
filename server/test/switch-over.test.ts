import { randomUUID } from 'crypto';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

import { installPostgresExtensions } from '../src/scripts/postgres-extensions';
import { applySwitchOver, planSwitchOver, useSchema } from '../src/scripts/switch-over';

const MIGRATIONS_FOLDER = join(dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');

describe.skipIf(process.env.BOOKORBIT_RUN_MIGRATION_E2E !== '1' || !process.env.DATABASE_URL)('Switch-over (e2e)', { timeout: 60_000 }, () => {
  let admin: Client;
  let client: Client;
  let databaseName: string;

  beforeEach(async () => {
    databaseName = `switch_over_${randomUUID().replace(/-/g, '').slice(0, 12)}_e2e`;
    const adminUrl = new URL(process.env.DATABASE_URL!);
    adminUrl.pathname = '/postgres';
    admin = new Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/${databaseName}`;
    client = new Client({ connectionString: url.toString() });
    await client.connect();
    await installPostgresExtensions(client);
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
    await client.query(`
      INSERT INTO users (id, username, name, password_hash, is_superuser) VALUES (1, 'owner', 'Owner', 'h1', true), (2, 'child', 'Child', 'h2', false);
      INSERT INTO user_permissions (user_id, permission_name) VALUES (2, 'library_download');
      INSERT INTO user_preferences (user_id, category, data) VALUES (2, 'display', '{"theme":"dark"}');
      INSERT INTO app_settings (key, value) VALUES
        ('allow_registration', 'true'), ('default_library_access', '{"libraryIds":[1]}'), ('book_dock_auto_finalize_enabled', 'true');
      INSERT INTO libraries (id, name) VALUES (1, 'Fiction');
      INSERT INTO library_folders (id, library_id, path) VALUES (1, 1, '/fixtures/fiction');
      INSERT INTO user_library_access (user_id, library_id) VALUES (2, 1);
      INSERT INTO books (library_id, library_folder_id, folder_path) VALUES (1, 1, '/fixtures/fiction/one'), (1, 1, '/fixtures/fiction/two');
      INSERT INTO genres (id, name) VALUES (1, 'Horror'), (2, 'Fantasy');
      INSERT INTO book_genres (book_id, genre_id) VALUES (1, 1), (1, 2);
      INSERT INTO user_content_filter_genres (user_id, filter_type, genre_id) VALUES (2, 'exclude', 1);
      INSERT INTO collections (user_id, name) VALUES (1, 'Favourites');
      CREATE TABLE cloud_book_file_objects (book_file_id integer PRIMARY KEY);
      INSERT INTO cloud_book_file_objects VALUES (1);
    `);
    await useSchema(client, 'public');
  }, 60_000);

  afterEach(async () => {
    await client?.end();
    await admin?.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
    await admin?.end();
  });

  async function rows(sql: string): Promise<unknown[]> {
    return (await client.query(sql)).rows as unknown[];
  }

  it('keeps accounts, permissions, restrictions and settings, and wipes the library', async () => {
    const plan = await applySwitchOver(client);
    expect(plan.access).toEqual([{ username: 'child', library: 'Fiction', level: 'viewer' }]);

    expect(await rows('SELECT username, password_hash FROM users ORDER BY id')).toEqual([
      { username: 'owner', password_hash: 'h1' },
      { username: 'child', password_hash: 'h2' },
    ]);
    expect(await rows('SELECT user_id, permission_name FROM user_permissions')).toEqual([{ user_id: 2, permission_name: 'library_download' }]);
    expect(await rows('SELECT data FROM user_preferences')).toEqual([{ data: { theme: 'dark' } }]);
    expect(await rows('SELECT name FROM genres')).toEqual([{ name: 'Horror' }]);
    expect(await rows('SELECT user_id, genre_id FROM user_content_filter_genres')).toEqual([{ user_id: 2, genre_id: 1 }]);
    expect(await rows('SELECT key, value FROM app_settings ORDER BY key')).toEqual([
      { key: 'allow_registration', value: 'true' },
      { key: 'book_dock_auto_finalize_enabled', value: 'false' },
    ]);
    const after = await planSwitchOver(client);
    expect(Object.values(after.wiped).every((rowCount) => rowCount === 0)).toBe(true);
  });

  it('never gives a new book the id of a wiped one', async () => {
    await applySwitchOver(client);
    await client.query(`INSERT INTO libraries (id, name) VALUES (9, 'New')`);
    expect(await rows('INSERT INTO books (library_id) VALUES (9) RETURNING id')).toEqual([{ id: 3 }]);
  });

  it('refuses to run, and changes nothing, when a table has no decision', async () => {
    await client.query('CREATE TABLE brand_new_feature (id integer)');
    await expect(applySwitchOver(client)).rejects.toThrow('brand_new_feature');
    expect(await rows('SELECT count(*)::int AS count FROM books')).toEqual([{ count: 2 }]);
  });
});
