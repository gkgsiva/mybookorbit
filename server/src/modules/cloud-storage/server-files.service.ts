import { Inject, Injectable } from '@nestjs/common';

import { BookFileStore } from './book-file-store';
import { CloudStorageSettings } from './cloud-storage.settings';
import type { ServerFilesConfig } from './server-files.config';
import { S3StorageProvider } from './providers/s3-storage.provider';
import type { StorageProvider } from './providers/storage-provider';

export const SERVER_FILES_STORE = Symbol('SERVER_FILES_STORE');

/** The folder mounted in the container of docs/GET_BOOK_FILES.md, which rclone offers as a bucket. */
const SERVER_BUCKET = 'books';

export function createServerFilesStore(server: ServerFilesConfig | null): StorageProvider | null {
  if (!server) return null;
  return new S3StorageProvider(
    {
      bucket: SERVER_BUCKET,
      region: 'us-east-1',
      endpoint: server.url,
      accessKeyId: server.accessKey,
      secretAccessKey: server.secretKey,
      forcePathStyle: true,
    },
    undefined,
    // A server that is off must not hold a request until Heroku ends it after 30 seconds.
    {
      maxAttempts: 2,
      requestHandler: {
        connectionTimeout: 5_000,
        socketTimeout: 20_000,
        ...(server.certificate ? { httpsAgent: { ca: server.certificate, keepAlive: true, maxSockets: 50 } } : {}),
      },
    },
  );
}

/** Book files on the owner's own server, which `rclone serve s3` offers read-only. */
@Injectable()
export class ServerFilesService extends BookFileStore {
  protected readonly storeName = 'server';
  protected readonly unavailable = 'No book server is set up';
  /** Short, so a file that was just finished can be found. */
  protected override readonly listingTtlMs = 60_000;

  constructor(settings: CloudStorageSettings, @Inject(SERVER_FILES_STORE) storage: StorageProvider | null) {
    super(settings, storage);
  }

  enabled(): boolean {
    return this.storage !== null;
  }
}
