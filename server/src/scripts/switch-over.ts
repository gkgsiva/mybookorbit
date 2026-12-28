import { spawnSync } from 'child_process';
import { statSync } from 'fs';
import { parseArgs } from 'util';
import { Client } from 'pg';
import { parse } from 'pg-connection-string';

import { sanitizeLogValue } from '../common/utils/log-sanitize.utils';
import { createPostgresClientConfig } from '../db/postgres-connection-config';
import { applyDatabaseSslModeToEnv } from './cloud/database-url';
import { KEPT_TABLES, PARTLY_KEPT_TABLES, RESET_APP_SETTINGS, WIPED_TABLES, WIPED_TABLES_FROM_MAIN } from './switch-over-tables';

const LEDGER_TABLE = /^__drizzle_migrations/;

type Queryable = Pick<Client, 'query'>;

export interface SwitchOverPlan {
  database: string;
  kept: Record<string, number>;
  wiped: Record<string, number>;
  /** Rows that stay in partly kept tables. */
  partlyKept: Record<string, number>;
  access: { username: string; library: string; level: string }[];
}

function quote(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

async function count(client: Queryable, from: string): Promise<number> {
  const { rows } = await client.query<{ count: string }>(`SELECT count(*) AS count FROM ${from}`);
  return Number(rows[0].count);
}

/** Limits every unqualified name to one schema, so another app's tables in a shared database cannot match. */
export async function useSchema(client: Queryable, schema: string): Promise<void> {
  await client.query(`SELECT set_config('search_path', $1, false)`, [quote(schema)]);
}

export async function planSwitchOver(client: Queryable): Promise<SwitchOverPlan> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p') AND n.nspname = current_schema() ORDER BY 1`,
  );
  const present = new Set(rows.map((row) => row.name));
  const partlyKeptNames = PARTLY_KEPT_TABLES.map((entry) => entry.table);
  const required: string[] = [...KEPT_TABLES, ...partlyKeptNames, ...WIPED_TABLES];

  const missing = required.filter((name) => !present.has(name));
  if (missing.length > 0) {
    throw new Error(`Tables are missing: ${missing.join(', ')}. Check --schema, and run this version's migrations first`);
  }
  const known = new Set<string>([...required, ...WIPED_TABLES_FROM_MAIN]);
  const unknown = [...present].filter((name) => !known.has(name) && !LEDGER_TABLE.test(name));
  if (unknown.length > 0) {
    throw new Error(`Tables without a keep or wipe decision: ${unknown.join(', ')}. Add them to switch-over-tables.ts`);
  }

  const plan: SwitchOverPlan = { database: '', kept: {}, wiped: {}, partlyKept: {}, access: [] };
  const database = await client.query<{ name: string }>('SELECT current_database() AS name');
  plan.database = database.rows[0].name;
  for (const table of KEPT_TABLES) plan.kept[table] = await count(client, quote(table));
  for (const table of [...WIPED_TABLES, ...WIPED_TABLES_FROM_MAIN]) {
    if (present.has(table)) plan.wiped[table] = await count(client, quote(table));
  }
  for (const { table, usedBy, column } of PARTLY_KEPT_TABLES) {
    plan.partlyKept[table] = await count(client, `${quote(table)} WHERE id IN (SELECT ${quote(column)} FROM ${quote(usedBy)})`);
  }
  const access = await client.query<SwitchOverPlan['access'][number]>(
    `SELECT u.username, l.name AS library, a.access_level::text AS level
     FROM user_library_access a JOIN users u ON u.id = a.user_id JOIN libraries l ON l.id = a.library_id
     ORDER BY u.username, l.name`,
  );
  plan.access = access.rows;
  return plan;
}

/**
 * Wipes everything outside the kept tables in one transaction, and rolls back unless the kept
 * tables have exactly the rows they had. Id sequences keep counting: stored files are named after
 * book ids, so a new book must never get the id of a wiped one.
 */
export async function applySwitchOver(client: Queryable): Promise<SwitchOverPlan> {
  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL lock_timeout = '15s'`);
    const wipedTables = Object.keys((await planSwitchOver(client)).wiped);
    const allTables = [...KEPT_TABLES, ...PARTLY_KEPT_TABLES.map((entry) => entry.table), ...wipedTables];
    await client.query(`LOCK TABLE ${allTables.map(quote).join(', ')} IN ACCESS EXCLUSIVE MODE`);
    const plan = await planSwitchOver(client);

    await client.query(`TRUNCATE TABLE ${wipedTables.map(quote).join(', ')} CONTINUE IDENTITY`);
    for (const { table, usedBy, column } of PARTLY_KEPT_TABLES) {
      await client.query(`DELETE FROM ${quote(table)} t WHERE NOT EXISTS (SELECT 1 FROM ${quote(usedBy)} k WHERE k.${quote(column)} = t.id)`);
    }

    const after = await planSwitchOver(client);
    const changed = KEPT_TABLES.filter((table) => after.kept[table] !== plan.kept[table]);
    const left = Object.keys(after.wiped).filter((table) => after.wiped[table] !== 0);
    if (changed.length > 0 || left.length > 0) {
      throw new Error(`Nothing was changed: unexpected row counts in ${[...changed, ...left].join(', ')}`);
    }

    for (const [key, value] of Object.entries(RESET_APP_SETTINGS)) {
      if (value === null) await client.query('DELETE FROM app_settings WHERE key = $1', [key]);
      else await client.query('UPDATE app_settings SET value = $2 WHERE key = $1', [key, value]);
    }
    await client.query('COMMIT');
    return plan;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

/** Uses PG* variables, not an argument, so the password never shows in the process list. */
function backUp(connectionString: string, schema: string, file: string): void {
  const config = parse(connectionString);
  const sslMode = new URL(connectionString).searchParams.get('sslmode');
  const env = {
    ...process.env,
    PGHOST: config.host ?? 'localhost',
    PGPORT: config.port ?? '5432',
    PGUSER: config.user ?? '',
    PGPASSWORD: config.password ?? '',
    PGDATABASE: config.database ?? '',
    // libpq has no "no-verify"; "require" encrypts without checking the certificate.
    ...(sslMode ? { PGSSLMODE: sslMode === 'no-verify' ? 'require' : sslMode } : {}),
  };
  const dump = spawnSync('pg_dump', ['--format=custom', `--schema=${quote(schema)}`, `--file=${file}`], { env, stdio: 'inherit' });
  if (dump.error) throw new Error(`pg_dump could not start: ${dump.error.message}`);
  if (dump.status !== 0) throw new Error(`pg_dump failed with exit code ${dump.status ?? 'unknown'}`);
  const check = spawnSync('pg_restore', ['--list', file], { encoding: 'utf8' });
  if (check.status !== 0 || !/TABLE DATA \S+ users /.test(check.stdout)) throw new Error('The backup file could not be read back');
  console.log(`Backup written to ${file} (${statSync(file).size} bytes)`);
}

function printPlan(plan: SwitchOverPlan, schema: string): void {
  const rows = (counts: Record<string, number>) => Object.entries(counts).filter(([, rowCount]) => rowCount > 0);
  const lines = [`Database: ${plan.database}, schema: ${schema}`, '', 'Kept (rows):'];
  for (const [table, rowCount] of rows(plan.kept)) lines.push(`  ${table}: ${rowCount}`);
  for (const [table, rowCount] of rows(plan.partlyKept)) lines.push(`  ${table}: ${rowCount} (used by content restrictions)`);
  lines.push('', 'Wiped (rows):');
  for (const [table, rowCount] of rows(plan.wiped)) lines.push(`  ${table}: ${rowCount}`);
  lines.push('', 'Library access to grant again afterwards:');
  for (const { username, library, level } of plan.access) lines.push(`  ${username}: ${library} (${level})`);
  if (plan.access.length === 0) lines.push('  none');
  console.log(lines.join('\n'));
}

/** Started by hand, so the SSL mode that the release and web processes set for Heroku Postgres is not in the URL yet. */
export function switchOverDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  applyDatabaseSslModeToEnv(env);
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  return env.DATABASE_URL;
}

const USAGE = `Usage: switch-over [--schema <name>] [--backup-file <path> | --backup-done <id>] [--confirm <database>]

Without --confirm it only shows what would be kept and wiped.
  --schema       Postgres schema with BookOrbit's tables (default: public; the Heroku app uses bookorbit)
  --backup-file  Write a pg_dump backup here first
  --backup-done  The id or name of a backup you already made, such as a Heroku Postgres backup
  --confirm      The database name from the preview; this wipes the library data`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      schema: { type: 'string', default: 'public' },
      'backup-file': { type: 'string' },
      'backup-done': { type: 'string' },
      confirm: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const connectionString = switchOverDatabaseUrl();

  const client = new Client(createPostgresClientConfig(connectionString));
  await client.connect();
  try {
    await useSchema(client, values.schema);
    const plan = await planSwitchOver(client);
    printPlan(plan, values.schema);
    if (values.confirm === undefined) {
      console.log('\nPreview only. Nothing was changed. Run with --help for the next step.');
      return;
    }
    if (values.confirm !== plan.database) throw new Error(`--confirm must be the database name, ${plan.database}`);
    if (values['backup-file']) backUp(connectionString, values.schema, values['backup-file']);
    else if (!values['backup-done']) throw new Error('A backup is required: pass --backup-file or --backup-done');

    const startedAt = Date.now();
    const backup = sanitizeLogValue(values['backup-file'] ?? values['backup-done'] ?? '');
    console.log(`[db.switch_over] [start] backup="${backup}" - switch-over started`);
    const applied = await applySwitchOver(client);
    const wipedRows = Object.values(applied.wiped).reduce((sum, rowCount) => sum + rowCount, 0);
    console.log(
      `[db.switch_over] [end] durationMs=${Date.now() - startedAt} users=${applied.kept.users} wipedRows=${wipedRows} - switch-over completed`,
    );
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const errorClass = error instanceof Error ? error.name : typeof error;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[db.switch_over] [fail] errorClass=${errorClass} error="${sanitizeLogValue(message)}" - nothing was wiped`);
    process.exit(1);
  });
}
