import { mkdirSync } from 'fs';

import { applyDatabaseEnv } from './database-url';

// Heroku web process. Upstream's entrypoint.sh fixes /data ownership with su-exec, which needs
// root; Heroku containers run unprivileged and keep everything worth keeping in S3 and Postgres.
applyDatabaseEnv();
process.env.STORAGE_DRIVER ??= 's3';
process.env.APP_DATA_PATH ??= '/tmp/bookorbit/data';
process.env.LIBRARY_BROWSE_ROOT ??= '/tmp/bookorbit/libraries';
process.env.TRUST_PROXY ??= 'true';
// Heroku sets HEROKU_APP_DEFAULT_DOMAIN_NAME when Dyno Metadata is on; an APP_URL config var wins.
if (!process.env.APP_URL && process.env.HEROKU_APP_DEFAULT_DOMAIN_NAME) process.env.APP_URL = `https://${process.env.HEROKU_APP_DEFAULT_DOMAIN_NAME}`;
// Essential-0 and Essential-1 Postgres plans allow 20 connections, which may be shared with other apps.
process.env.DATABASE_POOL_MAX ??= '5';
process.env.INGEST_CONCURRENCY ??= '1';
process.env.CACHE_MAX_BYTES ??= String(1024 ** 3);
for (const dir of [process.env.APP_DATA_PATH, process.env.LIBRARY_BROWSE_ROOT]) mkdirSync(dir, { recursive: true });

// eslint-disable-next-line @typescript-eslint/no-require-imports
require('../../main');
