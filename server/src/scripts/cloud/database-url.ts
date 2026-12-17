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
