import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { rm } from 'fs/promises';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { cloudStorageConfig } from './cloud-storage.config';

export type CacheEntryKind = 'book' | 'appdata';

export interface CacheEntry {
  path: string;
  kind: CacheEntryKind;
  size: number;
  mtimeMs: number;
  lastAccess: number;
}

const RECENT_ACCESS_GRACE_MS = 10 * 60_000;

/**
 * Remembers every local file whose bytes are known to be in object storage, and evicts the least
 * recently used of them when the dyno's disk use passes CACHE_MAX_BYTES. A file is only ever in
 * here once it is safe to delete locally.
 */
@Injectable()
export class LocalCacheService {
  private readonly logger = new Logger(LocalCacheService.name);
  private readonly entries = new Map<string, CacheEntry>();

  constructor(@Inject(cloudStorageConfig.KEY) private readonly config: ConfigType<typeof cloudStorageConfig>) {}

  get(path: string): CacheEntry | undefined {
    return this.entries.get(path);
  }

  record(path: string, kind: CacheEntryKind, size: number, mtimeMs: number, now = Date.now()): void {
    this.entries.set(path, { path, kind, size, mtimeMs, lastAccess: now });
  }

  touch(path: string, now = Date.now()): void {
    const entry = this.entries.get(path);
    if (entry) entry.lastAccess = now;
  }

  forget(path: string): void {
    this.entries.delete(path);
  }

  list(kind: CacheEntryKind): CacheEntry[] {
    return [...this.entries.values()].filter((entry) => entry.kind === kind);
  }

  totalBytes(): number {
    let total = 0;
    for (const entry of this.entries.values()) total += entry.size;
    return total;
  }

  /** Paths that would be evicted to get back under the budget; recently used files are kept. */
  planEviction(now = Date.now()): CacheEntry[] {
    let excess = this.totalBytes() - this.config.cacheMaxBytes;
    if (excess <= 0) return [];
    const victims: CacheEntry[] = [];
    const candidates = [...this.entries.values()]
      .filter((entry) => now - entry.lastAccess > RECENT_ACCESS_GRACE_MS)
      .sort((a, b) => a.lastAccess - b.lastAccess);
    for (const entry of candidates) {
      if (excess <= 0) break;
      victims.push(entry);
      excess -= entry.size;
    }
    return victims;
  }

  async evict(now = Date.now()): Promise<CacheEntry[]> {
    const victims = this.planEviction(now);
    if (victims.length === 0) return [];
    const event = 'cloud_storage.cache_evict';
    const startedAt = Date.now();
    let freedBytes = 0;
    for (const victim of victims) {
      this.entries.delete(victim.path);
      try {
        await rm(victim.path, { force: true });
        freedBytes += victim.size;
      } catch (err) {
        this.logger.warn(
          `[${event}] [fail] path="${sanitizeLogValue(victim.path)}" errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - cache eviction failed`,
        );
      }
    }
    this.logger.log(`[${event}] [end] durationMs=${Date.now() - startedAt} evictedCount=${victims.length} freedBytes=${freedBytes} - cache evicted`);
    return victims;
  }
}
