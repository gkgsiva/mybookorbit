import { mkdirSync } from 'fs';

import { applyDatabaseSslModeToEnv } from './database-url';

// Heroku web process. Upstream's entrypoint.sh fixes /data ownership with su-exec, which needs
// root; Heroku containers run unprivileged and keep everything worth keeping in S3 and Postgres.
applyDatabaseSslModeToEnv();
process.env.STORAGE_DRIVER ??= 's3';
process.env.APP_DATA_PATH ??= '/tmp/bookorbit/data';
process.env.LIBRARY_BROWSE_ROOT ??= '/tmp/bookorbit/libraries';
process.env.TRUST_PROXY ??= 'true';
// Essential-0 and Essential-1 Postgres plans allow 20 connections; leave room for the release phase and psql.
process.env.DATABASE_POOL_MAX ??= '10';
process.env.INGEST_CONCURRENCY ??= '1';
process.env.CACHE_MAX_BYTES ??= String(1024 ** 3);
for (const dir of [process.env.APP_DATA_PATH, process.env.LIBRARY_BROWSE_ROOT]) mkdirSync(dir, { recursive: true });

// eslint-disable-next-line @typescript-eslint/no-require-imports
require('../../main');
