import { spawnSync } from 'child_process';
import { join } from 'path';

import { applyDatabaseSslModeToEnv } from './database-url';
import { runCloudMigrations } from './migrate';

// Heroku release phase: upstream migrations first (they also install the Postgres extensions),
// then the fork's cloud storage tables.
async function release(): Promise<void> {
  applyDatabaseSslModeToEnv();
  const upstream = spawnSync(process.execPath, [join(__dirname, '..', 'migrate.js')], { stdio: 'inherit', env: process.env });
  if (upstream.status !== 0) throw new Error(`Upstream migrations failed with exit code ${upstream.status ?? 'unknown'}`);
  await runCloudMigrations();
}

release().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
