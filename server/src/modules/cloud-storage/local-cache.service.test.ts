import { mkdtemp, readdir, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

import { readCloudStorageConfig } from './cloud-storage.config';
import { LocalCacheService } from './local-cache.service';

function cacheWithBudget(bytes: number) {
  return new LocalCacheService({ ...readCloudStorageConfig({}), cacheMaxBytes: bytes });
}

describe('LocalCacheService', () => {
  it('plans nothing while under budget', () => {
    const cache = cacheWithBudget(100);
    cache.record('/a', 'book', 60, 0, 0);
    expect(cache.planEviction(60 * 60_000)).toEqual([]);
  });

  it('evicts least recently used files first and spares recent ones', () => {
    const cache = cacheWithBudget(100);
    const hour = 60 * 60_000;
    cache.record('/old', 'book', 80, 0, 0);
    cache.record('/older', 'appdata', 50, 0, -hour);
    cache.record('/fresh', 'book', 80, 0, hour);
    const victims = cache.planEviction(hour + 1).map((entry) => entry.path);
    expect(victims).toEqual(['/older', '/old']);
  });

  it('deletes evicted files from disk and forgets them', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cache-test-'));
    const path = join(dir, 'book.epub');
    await writeFile(path, 'x'.repeat(10));
    const cache = cacheWithBudget(5);
    cache.record(path, 'book', 10, 0, 0);
    await expect(cache.evict(60 * 60_000)).resolves.toHaveLength(1);
    expect(await readdir(dir)).toEqual([]);
    expect(cache.get(path)).toBeUndefined();
  });
});
