import { registerAs } from '@nestjs/config';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

export type CloudStorageDriver = 'disabled' | 's3' | 'filesystem';

export interface CloudStorageConfig {
  driver: CloudStorageDriver;
  keyPrefix: string;
  s3: {
    bucket: string;
    region: string | undefined;
    endpoint: string | undefined;
    accessKeyId: string | undefined;
    secretAccessKey: string | undefined;
    forcePathStyle: boolean;
  };
  filesystemRoot: string;
  presignTtlSeconds: number;
  cacheMaxBytes: number;
  syncIntervalMs: number;
  inboxConcurrency: number;
  tmpDir: string;
}

function parseDriver(value: string | undefined): CloudStorageDriver {
  const driver = value?.trim().toLowerCase();
  if (driver === 's3' || driver === 'filesystem') return driver;
  return 'disabled';
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

// Never empty: the Library app keeps its books under books/ at the bucket root, the same name as
// BookOrbit's own folder, so BookOrbit always writes inside a prefix of its own.
function normalizePrefix(value: string | undefined): string {
  const trimmed = (value ?? '').trim().replace(/^\/+|\/+$/g, '');
  return `${trimmed || 'bookorbit'}/`;
}

function firstSet(...values: (string | undefined)[]): string | undefined {
  return values.map((v) => v?.trim()).find((v) => !!v);
}

export function readCloudStorageConfig(env: NodeJS.ProcessEnv): CloudStorageConfig {
  // The Library app used S3_BUCKET and S3_ENDPOINT_URL, and Heroku's Bucketeer add-on sets its own
  // names; accepting them lets one bucket and one set of config vars serve both apps.
  const endpoint = firstSet(env.S3_ENDPOINT, env.S3_ENDPOINT_URL);
  return {
    driver: parseDriver(env.STORAGE_DRIVER),
    keyPrefix: normalizePrefix(env.S3_KEY_PREFIX),
    s3: {
      bucket: firstSet(env.S3_BUCKET_NAME, env.S3_BUCKET, env.BUCKETEER_BUCKET_NAME) ?? '',
      region: firstSet(env.AWS_REGION, env.AWS_DEFAULT_REGION, env.BUCKETEER_AWS_REGION),
      endpoint,
      accessKeyId: firstSet(env.AWS_ACCESS_KEY_ID, env.BUCKETEER_AWS_ACCESS_KEY_ID),
      secretAccessKey: firstSet(env.AWS_SECRET_ACCESS_KEY, env.BUCKETEER_AWS_SECRET_ACCESS_KEY),
      forcePathStyle: env.S3_FORCE_PATH_STYLE ? ['1', 'true', 'yes', 'on'].includes(env.S3_FORCE_PATH_STYLE.toLowerCase()) : !!endpoint,
    },
    filesystemRoot: resolve(env.STORAGE_FILESYSTEM_ROOT?.trim() || join(tmpdir(), 'bookorbit-object-store')),
    presignTtlSeconds: positiveInt(env.S3_PRESIGN_TTL_SECONDS, 300),
    cacheMaxBytes: positiveInt(env.CACHE_MAX_BYTES, 2 * 1024 ** 3),
    syncIntervalMs: positiveInt(env.CLOUD_SYNC_INTERVAL_MS, 30_000),
    inboxConcurrency: positiveInt(env.INGEST_CONCURRENCY, 2),
    tmpDir: resolve(env.TMP_DIR?.trim() || join(tmpdir(), 'bookorbit')),
  };
}

export const cloudStorageConfig = registerAs('cloudStorage', () => readCloudStorageConfig(process.env));
