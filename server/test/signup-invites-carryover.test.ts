import { randomUUID } from 'crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { Client, Pool } from 'pg';

import { installPostgresExtensions } from '../src/scripts/postgres-extensions';
import { withSignupInvitesCarryover } from '../src/scripts/signup-invites-carryover';

const MIGRATIONS_FOLDER = join(dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');
const LAST_SHARED_MIGRATION = 184;
const TOKEN = 'carryover-token-1234567890';

describe.skipIf(process.env.BOOKORBIT_RUN_MIGRATION_E2E !== '1' || !process.env.DATABASE_URL)(
  'Invite tables created by the older fork branch (e2e)',
  { timeout: 90_000 },
  () => {
    let admin: Client;
    let pool: Pool;
    let databaseName: string;
    let olderFolder: string;
    const migrations = readMigrationFiles({ migrationsFolder: MIGRATIONS_FOLDER });

    beforeEach(async () => {
      databaseName = `invite_carryover_${randomUUID().replace(/-/g, '').slice(0, 12)}_e2e`;
      const adminUrl = new URL(process.env.DATABASE_URL!);
      adminUrl.pathname = '/postgres';
      admin = new Client({ connectionString: adminUrl.toString() });
      await admin.connect();
      await admin.query(`CREATE DATABASE "${databaseName}"`);
      const url = new URL(process.env.DATABASE_URL!);
      url.pathname = `/${databaseName}`;
      pool = new Pool({ connectionString: url.toString(), max: 3 });
      await installPostgresExtensions(pool);

      olderFolder = await mkdtemp(join(tmpdir(), 'older-migrations-'));
      await cp(MIGRATIONS_FOLDER, olderFolder, { recursive: true });
      const journalPath = join(olderFolder, 'meta', '_journal.json');
      const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { idx: number }[] };
      journal.entries = journal.entries.filter((entry) => entry.idx <= LAST_SHARED_MIGRATION);
      await writeFile(journalPath, JSON.stringify(journal));
      await migrate(drizzle(pool), { migrationsFolder: olderFolder });

      await pool.query(await readFile(join(MIGRATIONS_FOLDER, '0195_signup_invites.sql'), 'utf8'));
      await pool.query(`
        INSERT INTO users (id, username, name, password_hash, is_superuser, active)
        VALUES (1, 'owner', 'Owner', 'owner-hash', true, true), (2, 'waiting', 'Waiting', 'waiting-hash', false, false);
        INSERT INTO signup_invite_links (token, created_by_user_id) VALUES ('${TOKEN}', 1);
        INSERT INTO signup_requests (user_id, created_at) VALUES (2, '2026-12-20T10:00:00Z');
      `);
    }, 90_000);

    afterEach(async () => {
      await pool?.end();
      await admin?.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
      await admin?.end();
      if (olderFolder) await rm(olderFolder, { recursive: true, force: true });
    });

    async function expectDataKept(): Promise<void> {
      const users = await pool.query('SELECT id, password_hash, active FROM users ORDER BY id');
      expect(users.rows).toEqual([
        { id: 1, password_hash: 'owner-hash', active: true },
        { id: 2, password_hash: 'waiting-hash', active: false },
      ]);
      const links = await pool.query('SELECT token, created_by_user_id FROM signup_invite_links');
      expect(links.rows).toEqual([{ token: TOKEN, created_by_user_id: 1 }]);
      const requests = await pool.query('SELECT user_id, created_at FROM signup_requests');
      expect(requests.rows).toEqual([{ user_id: 2, created_at: new Date('2026-12-20T10:00:00Z') }]);
      const holding = await pool.query(`SELECT 1 FROM pg_namespace WHERE nspname LIKE '%signup_carryover'`);
      expect(holding.rowCount).toBe(0);
    }

    const run = () => withSignupInvitesCarryover(pool, migrations, () => migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER }));

    it('keeps users, the link and pending requests, and does nothing on later runs', async () => {
      await run();
      await expectDataKept();
      await run();
      await expectDataKept();
      const applied = await pool.query('SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations');
      expect(applied.rows[0]).toEqual({ count: migrations.length });
    });

    it('puts the tables back when the migrations fail, then succeeds on a retry', async () => {
      await expect(withSignupInvitesCarryover(pool, migrations, () => Promise.reject(new Error('stopped')))).rejects.toThrow('stopped');
      await expectDataKept();
      await run();
      await expectDataKept();
    });
  },
);
