import { createHash } from 'crypto';
import { createReadStream, type Dirent } from 'fs';
import { copyFile, mkdir, readdir, rm, rmdir, stat } from 'fs/promises';
import { dirname, join, relative, sep } from 'path';
import type { Readable } from 'stream';

import { writeStreamAtomically } from './atomic-write';
import type { ByteRange, FolderPage, ListPage, StorageProvider, StoredObject } from './storage-provider';

/**
 * Stores objects in a local directory. Used for development and tests, so cloud mode can run end
 * to end without an AWS account; never meant for Heroku, where the directory would not survive.
 */
export class FilesystemStorageProvider implements StorageProvider {
  readonly driver = 'filesystem' as const;

  constructor(private readonly root: string) {}

  private pathFor(key: string): string {
    const path = join(this.root, ...key.split('/'));
    if (!path.startsWith(this.root + sep)) throw new Error(`Object key escapes the store: ${key}`);
    return path;
  }

  private async describe(key: string, path: string): Promise<StoredObject> {
    const info = await stat(path);
    const etag = createHash('md5').update(`${info.size}:${info.mtimeMs}`).digest('hex');
    return { key, size: info.size, etag, lastModified: info.mtime };
  }

  async putFile(key: string, localPath: string): Promise<StoredObject> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    await copyFile(localPath, path);
    return this.describe(key, path);
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      return await this.describe(key, this.pathFor(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async getStream(key: string, range?: ByteRange): Promise<Readable> {
    const path = this.pathFor(key);
    await stat(path);
    return createReadStream(path, range ? { start: range.start, end: range.end } : undefined);
  }

  async downloadToFile(key: string, destinationPath: string): Promise<StoredObject> {
    const path = this.pathFor(key);
    const described = await this.describe(key, path);
    await writeStreamAtomically(createReadStream(path), destinationPath);
    return described;
  }

  async delete(keys: string[]): Promise<void> {
    await Promise.all(keys.filter((key) => !key.endsWith('/')).map((key) => rm(this.pathFor(key), { force: true })));
    // Like S3, deleting a folder's own key leaves whatever else is inside it.
    for (const key of keys) if (key.endsWith('/')) await rmdir(this.pathFor(key)).catch(() => undefined);
  }

  async list(prefix: string, continuationToken?: string | null, maxKeys = 1000): Promise<ListPage> {
    const keys: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) await walk(full);
        else if (entry.isFile()) keys.push(relative(this.root, full).split(sep).join('/'));
      }
    };
    await walk(this.root);
    const matching = keys.filter((key) => key.startsWith(prefix)).sort();
    const startIndex = continuationToken ? matching.findIndex((key) => key > continuationToken) : 0;
    const page = startIndex < 0 ? [] : matching.slice(startIndex, startIndex + maxKeys);
    const objects = await Promise.all(page.map((key) => this.describe(key, this.pathFor(key))));
    const last = page.at(-1);
    return { objects, nextToken: last && matching.at(-1) !== last ? last : null };
  }

  async listFolder(prefix: string): Promise<FolderPage> {
    const dir = prefix ? this.pathFor(prefix.replace(/\/$/, '')) : this.root;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const names = (keep: (entry: Dirent) => boolean) =>
      entries
        .filter(keep)
        .map((entry) => entry.name)
        .sort();
    const objects = await Promise.all(names((entry) => entry.isFile()).map((name) => this.describe(`${prefix}${name}`, join(dir, name))));
    return { folders: names((entry) => entry.isDirectory()), objects, nextToken: null };
  }

  async createFolder(key: string): Promise<void> {
    await mkdir(this.pathFor(key), { recursive: true });
  }

  async copy(fromKey: string, toKey: string): Promise<StoredObject> {
    return this.putFile(toKey, this.pathFor(fromKey));
  }

  /** No URL to hand out: responses are streamed through the app instead. */
  presignGet(): Promise<null> {
    return Promise.resolve(null);
  }
}
