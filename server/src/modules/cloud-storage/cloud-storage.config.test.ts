import { describe, expect, it } from 'vitest';

import { readCloudStorageConfig } from './cloud-storage.config';

describe('readCloudStorageConfig', () => {
  it('is disabled unless a driver is chosen', () => {
    expect(readCloudStorageConfig({}).driver).toBe('disabled');
    expect(readCloudStorageConfig({ STORAGE_DRIVER: 'local' }).driver).toBe('disabled');
    expect(readCloudStorageConfig({ STORAGE_DRIVER: 'S3' }).driver).toBe('s3');
  });

  it('reads the standard S3 variables and normalizes the key prefix', () => {
    const config = readCloudStorageConfig({
      STORAGE_DRIVER: 's3',
      S3_BUCKET_NAME: 'books',
      AWS_REGION: 'eu-west-1',
      S3_KEY_PREFIX: '/bookorbit/',
    });
    expect(config.s3).toMatchObject({ bucket: 'books', region: 'eu-west-1', endpoint: undefined, forcePathStyle: false });
    expect(config.keyPrefix).toBe('bookorbit/');
  });

  it('always writes inside its own prefix, since the Library app uses books/ at the bucket root', () => {
    expect(readCloudStorageConfig({ STORAGE_DRIVER: 's3' }).keyPrefix).toBe('bookorbit/');
    expect(readCloudStorageConfig({ STORAGE_DRIVER: 's3', S3_KEY_PREFIX: ' / ' }).keyPrefix).toBe('bookorbit/');
  });

  it('accepts the Library app and Bucketeer variable names', () => {
    expect(readCloudStorageConfig({ S3_BUCKET: 'lib', S3_ENDPOINT_URL: 'https://r2.example' }).s3).toMatchObject({
      bucket: 'lib',
      endpoint: 'https://r2.example',
      forcePathStyle: true,
    });
    expect(
      readCloudStorageConfig({ BUCKETEER_BUCKET_NAME: 'b', BUCKETEER_AWS_ACCESS_KEY_ID: 'k', BUCKETEER_AWS_SECRET_ACCESS_KEY: 's' }).s3,
    ).toMatchObject({ bucket: 'b', accessKeyId: 'k', secretAccessKey: 's' });
  });

  it('falls back to defaults for invalid numbers', () => {
    const config = readCloudStorageConfig({ S3_PRESIGN_TTL_SECONDS: 'soon', CACHE_MAX_BYTES: '-1' });
    expect(config.presignTtlSeconds).toBe(300);
    expect(config.cacheMaxBytes).toBe(2 * 1024 ** 3);
  });
});
