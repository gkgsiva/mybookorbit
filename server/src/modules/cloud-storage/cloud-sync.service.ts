import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { mkdir } from 'fs/promises';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AppDataMirrorService } from './app-data-mirror.service';
import { BookFileObjectsRepository } from './book-file-objects.repository';
import { BookFileSyncService } from './book-file-sync.service';
import { BucketMountService } from './bucket-mount.service';
import { CloudStorageSettings } from './cloud-storage.settings';
import { LocalCacheService } from './local-cache.service';

const ORPHAN_SWEEP_EVERY_MS = 6 * 60 * 60_000;
const FIRST_ORPHAN_SWEEP_AFTER_MS = 3 * 60_000;
const SHUTDOWN_FLUSH_TIMEOUT_MS = 20_000;

function errorFields(err: unknown): string {
  return `errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}"`;
}

/**
 * The background loop of cloud mode: pushes new local writes to object storage, keeps the local
 * cache under its budget and removes objects whose rows were deleted. On SIGTERM (Heroku gives
 * 30 seconds) it runs one last pass so recent writes are not lost with the dyno.
 */
@Injectable()
export class CloudSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CloudSyncService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;
  private lastOrphanSweep = 0;

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly repo: BookFileObjectsRepository,
    private readonly bookFiles: BookFileSyncService,
    private readonly appData: AppDataMirrorService,
    private readonly cache: LocalCacheService,
    private readonly bucketMount: BucketMountService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.settings.enabled) return;
    const event = 'cloud_storage.bootstrap';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] driver=${this.settings.config.driver} - cloud storage starting`);
    try {
      // Library folders are local cache roots in cloud mode; upstream expects them to exist.
      for (const path of await this.repo.libraryFolderPaths()) await mkdir(path, { recursive: true });
      await mkdir(this.settings.config.tmpDir, { recursive: true });
      await this.bucketMount.mirror(this.bucketMount.mountRoot);
      await this.appData.hydrateEagerRoots();
      // The first sweep comes a few minutes after boot: an Eco dyno that sleeps would otherwise never reach it.
      this.lastOrphanSweep = Date.now() - ORPHAN_SWEEP_EVERY_MS + FIRST_ORPHAN_SWEEP_AFTER_MS;
      this.timer = setInterval(() => void this.runPass(), this.settings.config.syncIntervalMs);
      this.timer.unref();
      this.logger.log(
        `[${event}] [end] durationMs=${Date.now() - startedAt} intervalMs=${this.settings.config.syncIntervalMs} - cloud storage ready`,
      );
    } catch (err) {
      this.logger.error(`[${event}] [fail] durationMs=${Date.now() - startedAt} ${errorFields(err)} - cloud storage bootstrap failed`);
      throw err;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!this.settings.enabled) return;
    const flush = this.runPass();
    await Promise.race([flush, new Promise((resolve) => setTimeout(resolve, SHUTDOWN_FLUSH_TIMEOUT_MS).unref())]);
  }

  runPass(): Promise<void> {
    this.running ??= this.pass().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async pass(): Promise<void> {
    const startedAt = Date.now();
    try {
      const books = await this.bookFiles.syncPass();
      const appData = await this.appData.syncPass();
      const evicted = await this.cache.evict();
      for (const entry of evicted) if (entry.kind === 'appdata') this.appData.invalidate(entry.path);

      let orphans = 0;
      if (Date.now() - this.lastOrphanSweep > ORPHAN_SWEEP_EVERY_MS) {
        this.lastOrphanSweep = Date.now();
        orphans = (await this.bookFiles.sweepOrphans()) + (await this.appData.sweepCoverOrphans());
      }

      const changed = books.uploaded + books.failed + appData.uploaded + appData.deleted + appData.failed + evicted.length + orphans;
      if (changed > 0) {
        this.logger.log(
          `[cloud_storage.sync_pass] [end] durationMs=${Date.now() - startedAt} bookUploads=${books.uploaded} bookFailures=${books.failed} appDataUploads=${appData.uploaded} appDataDeletes=${appData.deleted} appDataFailures=${appData.failed} evictedCount=${evicted.length} orphansRemoved=${orphans} cacheBytes=${this.cache.totalBytes()} - sync pass completed`,
        );
      }
    } catch (err) {
      this.logger.error(`[cloud_storage.sync_pass] [fail] durationMs=${Date.now() - startedAt} ${errorFields(err)} - sync pass failed`);
    }
  }
}
