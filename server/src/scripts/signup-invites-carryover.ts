import type { MigrationMeta } from 'drizzle-orm/migrator';
import type { Pool, PoolClient } from 'pg';

import { sanitizeLogValue } from '../common/utils/log-sanitize.utils';

const TABLES = ['signup_invite_links', 'signup_requests'] as const;

type Options = {
  /** Schema holding `__drizzle_migrations`. */
  ledgerSchema?: string;
};

function quote(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

async function inTransaction<T>(pool: Pick<Pool, 'connect'>, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('bookorbit'), hashtext('signup-invites-carryover'))`);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function tableExists(client: PoolClient, schema: string, table: string): Promise<boolean> {
  const { rows } = await client.query<{ found: boolean }>('SELECT to_regclass($1) IS NOT NULL AS found', [`${quote(schema)}.${quote(table)}`]);
  return rows[0]?.found ?? false;
}

async function currentSchema(client: PoolClient): Promise<{ schema: string; holding: string }> {
  const { rows } = await client.query<{ schema: string }>('SELECT current_schema() AS schema');
  const schema = rows[0].schema;
  return { schema, holding: `${schema}_signup_carryover` };
}

async function setAside(client: PoolClient, migration: Pick<MigrationMeta, 'folderMillis'>, ledgerSchema: string): Promise<number> {
  const { schema, holding } = await currentSchema(client);
  if (await tableExists(client, ledgerSchema, '__drizzle_migrations')) {
    const { rows } = await client.query<{ applied: boolean }>(
      `SELECT coalesce(max(created_at) >= $1, false) AS applied FROM ${quote(ledgerSchema)}.__drizzle_migrations`,
      [migration.folderMillis],
    );
    if (rows[0]?.applied) return 0;
  }

  let moved = 0;
  for (const table of TABLES) {
    if (!(await tableExists(client, schema, table))) continue;
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${quote(holding)}`);
    await client.query(`ALTER TABLE ${quote(schema)}.${quote(table)} SET SCHEMA ${quote(holding)}`);
    moved += 1;
  }
  return moved;
}

async function bringBack(client: PoolClient): Promise<number> {
  const { schema, holding } = await currentSchema(client);
  let restored = 0;
  let remaining = false;
  for (const table of TABLES) {
    if (!(await tableExists(client, holding, table))) continue;
    remaining = true;
    const source = `${quote(holding)}.${quote(table)}`;
    const target = `${quote(schema)}.${quote(table)}`;
    if (await tableExists(client, schema, table)) {
      const columns = table === 'signup_invite_links' ? 'id, token, created_by_user_id, created_at' : 'user_id, created_at';
      const copied = await client.query(`INSERT INTO ${target} (${columns}) SELECT ${columns} FROM ${source} ON CONFLICT DO NOTHING`);
      await client.query(`DROP TABLE ${source}`);
      restored += copied.rowCount ?? 0;
    } else {
      await client.query(`ALTER TABLE ${source} SET SCHEMA ${quote(schema)}`);
    }
  }
  if (remaining) await client.query(`DROP SCHEMA ${quote(holding)}`);
  return restored;
}

/**
 * The fork's `main` branch created the invite tables from a separate migrations folder, so the
 * migration that creates them here would stop on its databases. This moves those tables out of the
 * way while the migrations run and copies their rows into the new ones, or puts the tables back
 * when the migrations fail. Tables left aside by an interrupted run are picked up by the next one.
 */
export async function withSignupInvitesCarryover(
  pool: Pick<Pool, 'connect'>,
  migrations: readonly Pick<MigrationMeta, 'folderMillis' | 'sql'>[],
  runMigrations: () => Promise<void>,
  { ledgerSchema = 'drizzle' }: Options = {},
): Promise<void> {
  const creation = migrations.find((migration) => migration.sql.some((statement) => statement.includes('CREATE TABLE "signup_invite_links"')));
  if (!creation) return runMigrations();

  const startedAt = Date.now();
  const moved = await inTransaction(pool, (client) => setAside(client, creation, ledgerSchema));
  if (moved > 0) console.log(`[db.signup-invites-carryover] [start] tables=${moved} - existing invite tables set aside`);

  try {
    await runMigrations();
  } catch (error) {
    await inTransaction(pool, bringBack).catch((restoreError: unknown) => {
      const errorClass = restoreError instanceof Error ? restoreError.name : typeof restoreError;
      const message = restoreError instanceof Error ? restoreError.message : String(restoreError);
      console.error(
        `[db.signup-invites-carryover] [fail] durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${sanitizeLogValue(message)}" - invite tables could not be put back`,
      );
    });
    throw error;
  }

  const restored = await inTransaction(pool, bringBack);
  if (moved > 0 || restored > 0) {
    console.log(`[db.signup-invites-carryover] [end] durationMs=${Date.now() - startedAt} rows=${restored} - existing invite data kept`);
  }
}
