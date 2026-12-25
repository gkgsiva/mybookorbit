import { existsSync } from 'fs';
import { cp, mkdtemp, readdir, readFile, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

import { createPostgresClientConfig } from '../../db/postgres-connection-config';
import { installPostgresExtensions } from '../postgres-extensions';
import { withSignupInvitesCarryover } from '../signup-invites-carryover';
import { RELEASE_CONNECT_TIMEOUT_MS } from './release-retry';

/**
 * Drizzle Kit writes foreign keys and types as "public"."table". Running BookOrbit in its own
 * schema means pointing those at that schema instead, in a copy of the migrations folder. The
 * rewrite is deterministic, so the migration hashes stay stable from one release to the next.
 */
export async function rewriteMigrationsForSchema(folder: string, schema: string): Promise<string> {
  const target = await mkdtemp(join(tmpdir(), `migrations-${schema}-`));
  await cp(folder, target, { recursive: true });
  for (const name of await readdir(target)) {
    if (!name.endsWith('.sql')) continue;
    const path = join(target, name);
    const sql = await readFile(path, 'utf8');
    await writeFile(path, sql.replaceAll('"public".', `"${schema}".`));
  }
  return target;
}

export function resolveUpstreamMigrationsFolder(): string {
  const candidates = [
    join(__dirname, '..', '..', '..', 'migrations'),
    join(__dirname, '..', '..', 'db', 'migrations'),
    join(process.cwd(), 'migrations'),
    join(process.cwd(), 'src', 'db', 'migrations'),
  ];
  const match = candidates.find((path) => existsSync(path));
  if (!match) throw new Error(`Unable to locate migrations folder. Checked: ${candidates.join(', ')}`);
  return match;
}

/**
 * The schema version of upstream's scripts/migrate.ts. It skips upstream's ledger and legacy
 * column fix-ups: they repair installs older than this fork and only look at "public" and
 * "drizzle", which in a shared database belong to other apps.
 */
export async function runUpstreamMigrationsInSchema(schema: string): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const pool = new Pool(
    createPostgresClientConfig(connectionString, { max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: RELEASE_CONNECT_TIMEOUT_MS }),
  );
  try {
    await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    // Extensions and the unaccent wrapper stay in public, where BookOrbit's SQL expects them.
    const client = await pool.connect();
    try {
      await client.query('SET search_path TO public');
      await installPostgresExtensions(client);
    } finally {
      await client.query('RESET search_path').catch(() => undefined);
      client.release();
    }
    const migrationsFolder = await rewriteMigrationsForSchema(resolveUpstreamMigrationsFolder(), schema);
    await withSignupInvitesCarryover(
      pool,
      readMigrationFiles({ migrationsFolder }),
      () => migrate(drizzle(pool), { migrationsFolder, migrationsSchema: schema, migrationsTable: '__drizzle_migrations' }),
      { ledgerSchema: schema },
    );
    console.log(`Migrations applied successfully in schema ${schema}`);
  } finally {
    await pool.end();
  }
}
