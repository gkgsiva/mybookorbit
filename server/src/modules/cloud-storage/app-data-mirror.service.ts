import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { utimes } from 'fs/promises';
import { dirname, join, relative, resolve, sep } from 'path';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookFileObjectsRepository } from './book-file-objects.repository';
import { CloudStorageSettings } from './cloud-storage.settings';
import { statOrNull, walkFiles } from './fs-walk';
import { LocalCacheService, type CacheEntry } from './local-cache.service';
import { appDataKey, appDataPrefix, contentTypeFor } from './object-keys';
import { STORAGE_PROVIDER, type StorageProvider, type StoredObject } from './providers/storage-provider';
import { SingleFlight } from './single-flight';

/** App data folders that hold user content. Caches, the dock and upload scratch space are left out. */
export const MIRRORED_APP_DATA_ROOTS = ['covers', 'authors', 'users', 'fonts', 'icons'] as const;
/** Small folders every dyno needs whole, fetched once at boot. */
const EAGER_ROOTS = ['fonts', 'icons'];
const STABLE_AFTER_MS = 2_000;

function errorFields(err: unknown): string {
  const errorClass = err instanceof Error ? err.name : 'Error';
  return `errorClass=${errorClass} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}"`;
}

/**
 * Mirrors the user-content parts of APP_DATA_PATH (covers, author photos, avatars, fonts, icons)
 * to object storage under appdata/, keeping the same relative layout. Upstream code keeps reading
 * and writing local paths; this service fetches a folder before it is read and pushes what changed.
 */
@Injectable()
export class AppDataMirrorService {
  private readonly logger = new Logger(AppDataMirrorService.name);
  private readonly appDataPath: string;
  private readonly hydratedDirs = new Set<string>();
  private readonly hydrations = new SingleFlight<void>();
  private readonly folderQueues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly cache: LocalCacheService,
    private readonly repo: BookFileObjectsRepository,
    config: ConfigService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider | null,
  ) {
    this.appDataPath = resolve(config.get<string>('storage.appDataPath') ?? '/data');
  }

  private get provider(): StorageProvider | null {
    return this.settings.enabled ? this.storage : null;
  }

  private relativeDir(absoluteDir: string): string | null {
    const rel = relative(this.appDataPath, resolve(absoluteDir));
    if (!rel || rel.startsWith('..') || resolve(this.appDataPath, rel) !== resolve(absoluteDir)) return null;
    const root = rel.split(sep)[0];
    return (MIRRORED_APP_DATA_ROOTS as readonly string[]).includes(root) ? rel.split(sep).join('/') : null;
  }

  /** Fetches every object under an app data folder (for example covers/12) that this dyno lacks. */
  async hydrateDir(absoluteDir: string): Promise<void> {
    if (!this.provider) return;
    const rel = this.relativeDir(absoluteDir);
    if (rel === null || this.hydratedDirs.has(rel)) return;
    await this.hydrations.run(rel, () => this.inFolderOrder(rel, () => this.hydrateRelative(rel)));
  }

  /**
   * Fetches a single file of an app data folder with one request, for reads that need nothing else
   * from it. A file that is not stored, or cannot be fetched, brings in the whole folder instead.
   */
  async hydrateFile(absolutePath: string, absoluteDir: string): Promise<void> {
    if (!this.provider) return;
    const rel = this.relativeDir(absoluteDir);
    if (rel === null || this.hydratedDirs.has(rel)) return;
    if (await this.inFolderOrder(rel, () => this.fetchFile(rel, resolve(absolutePath)))) return;
    await this.hydrateDir(absoluteDir);
  }

  private async fetchFile(rel: string, localPath: string): Promise<boolean> {
    const provider = this.provider;
    if (!provider || this.hydratedDirs.has(rel) || (await statOrNull(localPath))) return true;
    try {
      const key = appDataKey(this.settings.config.baseFolder, relative(this.appDataPath, localPath));
      await this.recordDownload(localPath, await provider.downloadToFile(key, localPath));
      return true;
    } catch {
      // The folder fetch that follows reports a storage failure.
      return false;
    }
  }

  private async recordDownload(localPath: string, object: StoredObject): Promise<void> {
    const mtime = object.lastModified ?? new Date();
    await utimes(localPath, mtime, mtime);
    this.cache.record(localPath, 'appdata', object.size, mtime.getTime());
  }

  /**
   * One fetch per folder at a time. A cover write fetches its folder first, so it also waits for a
   * thumbnail still on its way, which would otherwise land on top of the new one.
   */
  private inFolderOrder<T>(rel: string, task: () => Promise<T>): Promise<T> {
    const previous = this.folderQueues.get(rel) ?? Promise.resolve();
    const next = previous.then(task, task);
    this.folderQueues.set(rel, next);
    const release = () => {
      if (this.folderQueues.get(rel) === next) this.folderQueues.delete(rel);
    };
    next.then(release, release);
    return next;
  }

  hydrateRelativeDir(relativeDir: string): Promise<void> {
    return this.hydrateDir(join(this.appDataPath, relativeDir));
  }

  private async hydrateRelative(rel: string): Promise<void> {
    const provider = this.provider;
    if (!provider) return;
    const prefix = `${appDataKey(this.settings.config.baseFolder, rel)}/`;
    const keyRoot = appDataPrefix(this.settings.config.baseFolder);
    const event = 'cloud_storage.hydrate_app_data';
    const startedAt = Date.now();
    let downloaded = 0;
    try {
      let token: string | null = null;
      do {
        const page = await provider.list(prefix, token);
        for (const object of page.objects) {
          const localPath = join(this.appDataPath, ...object.key.slice(keyRoot.length).split('/'));
          const local = await statOrNull(localPath);
          if (local && local.size === object.size) {
            if (!this.cache.get(localPath)) this.cache.record(localPath, 'appdata', local.size, local.mtimeMs);
            continue;
          }
          await provider.downloadToFile(object.key, localPath);
          await this.recordDownload(localPath, object);
          downloaded += 1;
        }
        token = page.nextToken;
      } while (token);
      this.hydratedDirs.add(rel);
      if (downloaded > 0) {
        this.logger.debug(
          `[${event}] [end] dir="${sanitizeLogValue(rel)}" durationMs=${Date.now() - startedAt} downloadedCount=${downloaded} - app data hydrated`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] dir="${sanitizeLogValue(rel)}" durationMs=${Date.now() - startedAt} downloadedCount=${downloaded} ${errorFields(err)} - app data hydration failed`,
      );
      throw err;
    }
  }

  async hydrateEagerRoots(): Promise<void> {
    for (const root of EAGER_ROOTS) await this.hydrateRelativeDir(root);
  }

  /** Forgets that a folder is complete locally, so the next read fetches it again. Called on eviction. */
  invalidate(localPath: string): void {
    const rel = this.relativeDir(dirname(localPath));
    if (rel === null) return;
    for (const dir of [...this.hydratedDirs]) if (rel === dir || rel.startsWith(`${dir}/`)) this.hydratedDirs.delete(dir);
  }

  /** Uploads new or changed files and deletes objects for files removed locally since they were seen. */
  async syncPass(now = Date.now()): Promise<{ uploaded: number; deleted: number; failed: number }> {
    const result = { uploaded: 0, deleted: 0, failed: 0 };
    const provider = this.provider;
    if (!provider) return result;

    const seen = new Set<string>();
    for (const root of MIRRORED_APP_DATA_ROOTS) {
      for (const walked of await walkFiles(join(this.appDataPath, root))) {
        seen.add(walked.path);
        const known = this.cache.get(walked.path);
        if (known && known.size === walked.stats.size && known.mtimeMs === walked.stats.mtimeMs) continue;
        if (now - walked.stats.mtimeMs < STABLE_AFTER_MS) continue;
        const rel = relative(this.appDataPath, walked.path);
        try {
          await provider.putFile(appDataKey(this.settings.config.baseFolder, rel), walked.path, contentTypeFor(walked.path));
          this.cache.record(walked.path, 'appdata', walked.stats.size, walked.stats.mtimeMs);
          result.uploaded += 1;
        } catch (err) {
          result.failed += 1;
          this.logger.warn(`[cloud_storage.upload_app_data] [fail] path="${sanitizeLogValue(rel)}" ${errorFields(err)} - app data upload failed`);
        }
      }
    }

    const removed: CacheEntry[] = [];
    for (const entry of this.cache.list('appdata')) {
      if (seen.has(entry.path)) continue;
      if ((await statOrNull(entry.path)) !== null) continue;
      removed.push(entry);
    }
    if (removed.length > 0) {
      try {
        await provider.delete(removed.map((entry) => appDataKey(this.settings.config.baseFolder, relative(this.appDataPath, entry.path))));
        for (const entry of removed) this.cache.forget(entry.path);
        result.deleted = removed.length;
      } catch (err) {
        result.failed += removed.length;
        this.logger.warn(`[cloud_storage.delete_app_data] [fail] count=${removed.length} ${errorFields(err)} - app data delete failed`);
      }
    }
    return result;
  }

  /** Deletes cover folders of books that no longer exist, whose local copy was never on this dyno. */
  async sweepCoverOrphans(): Promise<number> {
    const provider = this.provider;
    if (!provider) return 0;
    const event = 'cloud_storage.sweep_cover_orphans';
    const startedAt = Date.now();
    const prefix = `${appDataKey(this.settings.config.baseFolder, 'covers')}/`;
    let removed = 0;
    try {
      let token: string | null = null;
      do {
        const page = await provider.list(prefix, token);
        const keysByBook = new Map<number, string[]>();
        for (const object of page.objects) {
          const bookId = Number(object.key.slice(prefix.length).split('/')[0]);
          if (!Number.isInteger(bookId)) continue;
          keysByBook.set(bookId, [...(keysByBook.get(bookId) ?? []), object.key]);
        }
        const missing = await this.repo.missingBookIds([...keysByBook.keys()]);
        const keys = missing.flatMap((id) => keysByBook.get(id) ?? []);
        if (keys.length > 0) {
          await provider.delete(keys);
          removed += keys.length;
        }
        token = page.nextToken;
      } while (token);
      if (removed > 0)
        this.logger.log(`[${event}] [end] durationMs=${Date.now() - startedAt} removedCount=${removed} - orphaned cover objects deleted`);
      return removed;
    } catch (err) {
      this.logger.error(
        `[${event}] [fail] durationMs=${Date.now() - startedAt} removedCount=${removed} ${errorFields(err)} - cover orphan sweep failed`,
      );
      throw err;
    }
  }
}
