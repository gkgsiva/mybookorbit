import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { mkdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { text } from 'stream/consumers';

import { CloudStorageSettings } from './cloud-storage.settings';
import { STORAGE_PROVIDER, type StorageProvider } from './providers/storage-provider';

/**
 * A folder in the bucket through which this server and a helper on another machine leave each other
 * files. Neither has to reach the other, so the helper needs no open port and does not keep this
 * server awake. Names are relative to that folder.
 */
@Injectable()
export class HelperMailbox {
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

  private key(name: string): string {
    return `${this.settings.config.baseFolder}downloads/${name}`;
  }

  private async withTempDir<T>(use: (dir: string) => Promise<T>): Promise<T> {
    const dir = join(this.settings.config.tmpDir, 'mailbox', randomUUID());
    try {
      await mkdir(dir, { recursive: true });
      return await use(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async put(name: string, content: string): Promise<void> {
    await this.withTempDir(async (dir) => {
      const path = join(dir, 'content');
      await writeFile(path, content);
      await this.provider().putFile(this.key(name), path, 'application/json');
    });
  }

  /** Leaves a request for the helper and rings for it. */
  async send(id: string, request: object): Promise<void> {
    await this.put(`requests/${id}.json`, JSON.stringify(request));
    await this.ring();
  }

  private ring(): Promise<void> {
    return this.put('ring', randomUUID());
  }

  async answer<T>(id: string): Promise<T | null> {
    const key = this.key(`answers/${id}.json`);
    if (!(await this.provider().head(key))) return null;
    return JSON.parse(await text(await this.provider().getStream(key))) as T;
  }

  /** Fetches the file that came with an answer to a temporary path for as long as `use` runs. */
  async withFile<T>(id: string, use: (path: string) => Promise<T>): Promise<T> {
    return this.withTempDir(async (dir) => {
      const path = join(dir, 'file');
      await this.provider().downloadToFile(this.key(`files/${id}`), path);
      return use(path);
    });
  }

  /** Takes everything about a request away, which also tells the helper to stop working on it. */
  async clear(id: string): Promise<void> {
    await this.provider().delete([`requests/${id}.json`, `answers/${id}.json`, `files/${id}`].map((name) => this.key(name)));
    await this.ring();
  }
}
