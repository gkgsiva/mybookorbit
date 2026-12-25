import { spawnSync } from 'child_process';
import { join } from 'path';

import { applyDatabaseEnv, databaseSchema } from './database-url';
import { runCloudMigrations } from './migrate';
import { withDbRetry } from './release-retry';
import { runUpstreamMigrationsInSchema } from './schema-migrations';

// Heroku release phase: upstream migrations first (they also install the Postgres extensions),
// then the fork's cloud storage tables. With a schema of its own, BookOrbit can share a database.
async function release(): Promise<void> {
  applyDatabaseEnv();
  const schema = databaseSchema();
  if (schema !== 'public') {
    await withDbRetry('release.upstream_migrations', () => runUpstreamMigrationsInSchema(schema));
    await withDbRetry('release.cloud_migrations', runCloudMigrations);
    return;
  }
  const upstream = spawnSync(process.execPath, [join(__dirname, '..', 'migrate.js')], { stdio: 'inherit', env: process.env });
  if (upstream.status !== 0) throw new Error(`Upstream migrations failed with exit code ${upstream.status ?? 'unknown'}`);
  await withDbRetry('release.cloud_migrations', runCloudMigrations);
}

release().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
