import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { mkdir, rm } from 'fs/promises';
import { join } from 'path';
import { buffer } from 'stream/consumers';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { CloudStorageSettings } from './cloud-storage.settings';
import { isImportableBookKey } from './object-keys';
import { STORAGE_PROVIDER, type StorageProvider } from './providers/storage-provider';
import { SingleFlight } from './single-flight';

const LISTING_TTL_MS = 10 * 60_000;
const MAX_LISTED_OBJECTS = 50_000;
/** Pages of 1000 entries read of one folder. */
const MAX_FOLDER_PAGES = 5;

export interface BucketObject {
  key: string;
  size: number;
}

/**
 * Read-only access to the book files elsewhere in the bucket: the old library's, or another app's.
 * Files in BookOrbit's own folder are left out, because each already belongs to a book.
 */
@Injectable()
export class BucketFilesService {
  private readonly logger = new Logger(BucketFilesService.name);
  private readonly listings = new SingleFlight<BucketObject[]>();
  private listing: BucketObject[] | null = null;
  private truncated = false;
  private expiry: NodeJS.Timeout | null = null;

  constructor(
    private readonly settings: CloudStorageSettings,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider | null,
  ) {}

  enabled(): boolean {
    return this.settings.enabled && this.storage !== null;
  }

  private provider(): StorageProvider {
    if (!this.settings.enabled || !this.storage) throw new ServiceUnavailableException('Cloud storage is not enabled on this server');
    return this.storage;
  }

  /** A book file BookOrbit does not store itself. */
  isForeignBook(key: string): boolean {
    return isImportableBookKey(key) && !key.startsWith(this.settings.config.baseFolder);
  }

  async browse(prefix: string): Promise<{ folders: string[]; files: BucketObject[]; truncated: boolean }> {
    const provider = this.provider();
    const base = this.settings.config.baseFolder;
    const folders: string[] = [];
    const files: BucketObject[] = [];
    if (prefix.startsWith(base)) return { folders, files, truncated: false };
    let token: string | null = null;
    for (let page = 0; page < MAX_FOLDER_PAGES; page += 1) {
      const listed = await provider.listFolder(prefix, token);
      folders.push(...listed.folders.filter((name) => `${prefix}${name}/` !== base));
      for (const object of listed.objects) if (this.isForeignBook(object.key)) files.push({ key: object.key, size: object.size });
      token = listed.nextToken;
      if (!token) return { folders, files, truncated: false };
    }
    return { folders, files, truncated: true };
  }

  /** Every such book file in the bucket. Kept for a few minutes, then dropped to give the memory back. */
  async all(options: { fresh?: boolean } = {}): Promise<BucketObject[]> {
    if (this.listing && !options.fresh) return this.listing;
    return this.listings.run('all', () => this.listAll());
  }

  private async listAll(): Promise<BucketObject[]> {
    const event = 'cloud_storage.bucket_list';
    const startedAt = Date.now();
    const provider = this.provider();
    const objects: BucketObject[] = [];
    let token: string | null = null;
    this.logger.log(`[${event}] [start] - listing the book files in the bucket`);
    try {
      do {
        const page = await provider.list('', token);
        for (const object of page.objects) if (this.isForeignBook(object.key)) objects.push({ key: object.key, size: object.size });
        token = page.nextToken;
      } while (token && objects.length < MAX_LISTED_OBJECTS);
      this.truncated = token !== null;
      this.keep(objects);
      this.logger.log(
        `[${event}] [end] durationMs=${Date.now() - startedAt} fileCount=${objects.length} truncated=${token !== null} - bucket book files listed`,
      );
      return objects;
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - listing the bucket failed`,
      );
      throw new ServiceUnavailableException('The bucket could not be listed');
    }
  }

  private keep(objects: BucketObject[]): void {
    if (this.expiry) clearTimeout(this.expiry);
    this.listing = objects;
    this.expiry = setTimeout(() => {
      this.listing = null;
      this.expiry = null;
    }, LISTING_TTL_MS);
    this.expiry.unref();
  }

  /** The bucket holds more book files than the last listing took in. */
  listingTruncated(): boolean {
    return this.truncated;
  }

  /** Bytes `start` up to and including `end`, for reading a file's details without fetching all of it. */
  async readRange(key: string, start: number, end: number): Promise<Buffer> {
    return buffer(await this.provider().getStream(key, { start, end }));
  }

  /** Fetches a file to a temporary path for as long as `use` runs. The original is only read. */
  async withLocalCopy<T>(key: string, use: (path: string) => Promise<T>): Promise<T> {
    const provider = this.provider();
    const dir = join(this.settings.config.tmpDir, 'bucket', randomUUID());
    try {
      await mkdir(dir, { recursive: true });
      const path = join(dir, 'file');
      await provider.downloadToFile(key, path);
      return await use(path);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
