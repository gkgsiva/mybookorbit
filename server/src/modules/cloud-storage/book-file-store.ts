import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { mkdir, rm } from 'fs/promises';
import { join } from 'path';
import { buffer } from 'stream/consumers';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { CloudStorageSettings } from './cloud-storage.settings';
import { isImportableBookKey } from './object-keys';
import type { FolderPage, StorageProvider } from './providers/storage-provider';
import { SingleFlight } from './single-flight';

const MAX_LISTED_OBJECTS = 50_000;
/** Pages of 1000 entries read of one folder. */
const MAX_FOLDER_PAGES = 5;

export interface BucketObject {
  key: string;
  size: number;
}

/** Read-only access to a store with book files that BookOrbit does not keep itself. */
export abstract class BookFileStore {
  private readonly logger = new Logger(this.constructor.name);
  private readonly listings = new SingleFlight<BucketObject[]>();
  private listing: BucketObject[] | null = null;
  private truncated = false;
  private expiry: NodeJS.Timeout | null = null;

  /** The store's name in the log. */
  protected abstract readonly storeName: string;
  protected abstract readonly unavailable: string;
  protected readonly listingTtlMs: number = 10 * 60_000;

  protected constructor(
    protected readonly settings: CloudStorageSettings,
    protected readonly storage: StorageProvider | null,
  ) {}

  abstract enabled(): boolean;

  /** A folder whose files are left out, ending in a slash. */
  protected ownFolder(): string | null {
    return null;
  }

  private provider(): StorageProvider {
    if (!this.enabled() || !this.storage) throw new ServiceUnavailableException(this.unavailable);
    return this.storage;
  }

  /** A book file BookOrbit does not store itself. */
  isForeignBook(key: string): boolean {
    const own = this.ownFolder();
    return isImportableBookKey(key) && (own === null || !key.startsWith(own));
  }

  async browse(prefix: string): Promise<{ folders: string[]; files: BucketObject[]; truncated: boolean }> {
    const provider = this.provider();
    const own = this.ownFolder();
    const folders: string[] = [];
    const files: BucketObject[] = [];
    if (own !== null && prefix.startsWith(own)) return { folders, files, truncated: false };
    let token: string | null = null;
    for (let page = 0; page < MAX_FOLDER_PAGES; page += 1) {
      const listed = await this.folderPage(provider, prefix, token);
      folders.push(...listed.folders.filter((name) => `${prefix}${name}/` !== own));
      for (const object of listed.objects) if (this.isForeignBook(object.key)) files.push({ key: object.key, size: object.size });
      token = listed.nextToken;
      if (!token) return { folders, files, truncated: false };
    }
    return { folders, files, truncated: true };
  }

  private async folderPage(provider: StorageProvider, prefix: string, token: string | null): Promise<FolderPage> {
    try {
      return await provider.listFolder(prefix, token);
    } catch (err) {
      this.logger.warn(
        `[cloud_storage.browse_folder] [fail] store=${this.storeName} prefix="${sanitizeLogValue(prefix)}" errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - folder not listed`,
      );
      throw new ServiceUnavailableException('The folder could not be listed');
    }
  }

  /** Every such book file in the store. Kept for a few minutes, then dropped to give the memory back. */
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
    this.logger.log(`[${event}] [start] store=${this.storeName} - listing book files`);
    try {
      do {
        const page = await provider.list('', token);
        for (const object of page.objects) if (this.isForeignBook(object.key)) objects.push({ key: object.key, size: object.size });
        token = page.nextToken;
      } while (token && objects.length < MAX_LISTED_OBJECTS);
      this.truncated = token !== null;
      this.keep(objects);
      this.logger.log(
        `[${event}] [end] store=${this.storeName} durationMs=${Date.now() - startedAt} fileCount=${objects.length} truncated=${token !== null} - book files listed`,
      );
      return objects;
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] store=${this.storeName} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - listing book files failed`,
      );
      throw new ServiceUnavailableException('The book files could not be listed');
    }
  }

  private keep(objects: BucketObject[]): void {
    if (this.expiry) clearTimeout(this.expiry);
    this.listing = objects;
    this.expiry = setTimeout(() => {
      this.listing = null;
      this.expiry = null;
    }, this.listingTtlMs);
    this.expiry.unref();
  }

  /** The store holds more book files than the last listing took in. */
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
