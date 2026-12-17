import { existsSync } from 'fs';
import { join } from 'path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

import { createPostgresClientConfig } from '../../db/postgres-connection-config';
import { applyDatabaseEnv, databaseSchema } from './database-url';
import { RELEASE_CONNECT_TIMEOUT_MS } from './release-retry';
import { rewriteMigrationsForSchema } from './schema-migrations';

export const CLOUD_MIGRATIONS_TABLE = '__drizzle_migrations_cloud';

function resolveCloudMigrationsFolder(): string {
  const candidates = [
    join(__dirname, '..', '..', '..', 'cloud-migrations'),
    join(__dirname, '..', '..', 'db', 'cloud-migrations'),
    join(process.cwd(), 'cloud-migrations'),
    join(process.cwd(), 'src', 'db', 'cloud-migrations'),
  ];
  const match = candidates.find((path) => existsSync(path));
  if (!match) throw new Error(`Unable to locate cloud migrations folder. Checked: ${candidates.join(', ')}`);
  return match;
}

export async function runCloudMigrations(): Promise<void> {
  applyDatabaseEnv();
  const schema = databaseSchema();
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');

  const pool = new Pool(
    createPostgresClientConfig(connectionString, { max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: RELEASE_CONNECT_TIMEOUT_MS }),
  );
  try {
    const folder = resolveCloudMigrationsFolder();
    const migrationsFolder = schema === 'public' ? folder : await rewriteMigrationsForSchema(folder, schema);
    const migrationsSchema = schema === 'public' ? 'drizzle' : schema;
    await migrate(drizzle(pool), { migrationsFolder, migrationsTable: CLOUD_MIGRATIONS_TABLE, migrationsSchema });
    console.log(`Cloud storage migrations applied from ${migrationsFolder}`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runCloudMigrations().catch((err: unknown) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    process.exit(1);
  });
}
