const SSL_MODES = new Set(['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full', 'no-verify']);

/**
 * Heroku Postgres certificates do not chain to a public CA, so node-postgres needs
 * sslmode=no-verify. DATABASE_SSL lets the deploy say so without editing DATABASE_URL, which
 * Heroku rotates on its own.
 */
export function withDatabaseSslMode(databaseUrl: string, sslMode: string | undefined): string {
  const mode = sslMode?.trim().toLowerCase();
  if (!mode || mode === 'false' || mode === 'off') return databaseUrl;
  if (!SSL_MODES.has(mode)) throw new Error(`DATABASE_SSL must be one of ${[...SSL_MODES].join(', ')}`);

  const url = new URL(databaseUrl);
  if (url.searchParams.has('sslmode')) return databaseUrl;
  url.searchParams.set('sslmode', mode);
  return url.toString();
}

/** On a Heroku dyno (DYNO is set) SSL defaults to no-verify, since Heroku Postgres refuses unencrypted connections. */
export function applyDatabaseSslModeToEnv(env: NodeJS.ProcessEnv = process.env): void {
  const mode = env.DATABASE_SSL ?? (env.DYNO ? 'no-verify' : undefined);
  if (env.DATABASE_URL) env.DATABASE_URL = withDatabaseSslMode(env.DATABASE_URL, mode);
}

const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Postgres schema for BookOrbit's tables. On Heroku it defaults to "bookorbit", so BookOrbit can
 * share one database with other apps without touching their tables in "public".
 */
export function databaseSchema(env: NodeJS.ProcessEnv = process.env): string {
  const schema = env.DATABASE_SCHEMA?.trim() || (env.DYNO ? 'bookorbit' : 'public');
  if (!SCHEMA_NAME.test(schema)) throw new Error('DATABASE_SCHEMA must be a lowercase Postgres identifier');
  return schema;
}

/** Puts the schema first on every connection's search_path; public stays second for the shared extensions. */
export function withSearchPath(databaseUrl: string, schema: string): string {
  if (schema === 'public') return databaseUrl;
  const url = new URL(databaseUrl);
  if (url.searchParams.has('options')) return databaseUrl;
  url.searchParams.set('options', `-c search_path=${schema},public`);
  return url.toString();
}

/** SSL mode and schema for every Heroku process: release, web and the bootstrap CLI. */
export function applyDatabaseEnv(env: NodeJS.ProcessEnv = process.env): void {
  applyDatabaseSslModeToEnv(env);
  if (env.DATABASE_URL) env.DATABASE_URL = withSearchPath(env.DATABASE_URL, databaseSchema(env));
}
