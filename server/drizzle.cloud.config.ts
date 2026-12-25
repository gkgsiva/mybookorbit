import type { Config } from 'drizzle-kit';

// Fork-only tables for cloud storage. Kept apart from upstream's schema, migrations folder and
// ledger so a BookOrbit release never conflicts with them.
export default {
  schema: './src/db/cloud-schema/index.ts',
  out: './src/db/cloud-migrations',
  dialect: 'postgresql',
  migrations: { table: '__drizzle_migrations_cloud', schema: 'drizzle' },
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://bookorbit:bookorbit@localhost:5432/bookorbit',
  },
} satisfies Config;
