import { mkdtemp, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

import type { BookFileObjectsRepository } from './book-file-objects.repository';
import { BookFileSyncService } from './book-file-sync.service';
import type { CloudStorageSettings } from './cloud-storage.settings';
import { LocalCacheService } from './local-cache.service';
import type { StorageProvider } from './providers/storage-provider';

function setup() {
  const settings = { enabled: true, config: { keyPrefix: 'bookorbit/', cacheMaxBytes: 1e9 } } as unknown as CloudStorageSettings;
  const repo = { findOrphans: vi.fn(), deleteObjects: vi.fn(), upsertObject: vi.fn(), findFilesForBook: vi.fn(), findFilesByPaths: vi.fn() };
  const provider = {
    delete: vi.fn(),
    putFile: vi.fn((key: string) => Promise.resolve({ key, size: 3, etag: 'e', lastModified: null })),
  };
  const service = new BookFileSyncService(
    settings,
    repo as unknown as BookFileObjectsRepository,
    new LocalCacheService(settings),
    provider as unknown as StorageProvider,
  );
  return { service, repo, provider };
}

const object = (bookFileId: number, objectKey: string) => ({ bookFileId, objectKey }) as never;

describe('BookFileSyncService with files linked from another folder', () => {
  it("forgets orphaned linked objects without deleting the other app's files", async () => {
    const { service, repo, provider } = setup();
    repo.findOrphans.mockResolvedValueOnce([object(1, 'bookorbit/books/1/a/x.epub'), object(2, 'ircbooks/7/y.epub')]).mockResolvedValueOnce([]);

    expect(await service.sweepOrphans()).toBe(2);
    expect(provider.delete).toHaveBeenCalledWith(['bookorbit/books/1/a/x.epub']);
    expect(repo.deleteObjects).toHaveBeenCalledWith([1, 2]);
  });

  it('uploads a changed linked file under its own key instead of overwriting the original', async () => {
    const { service, provider } = setup();
    const dir = await mkdtemp(join(tmpdir(), 'sync-'));
    const path = join(dir, 'y.epub');
    await writeFile(path, 'new');
    const row = { id: 2, bookId: 9, publicId: 'pub', absolutePath: path, format: 'epub', role: 'primary' };

    const stored = await service.upload(row, path, 3, Date.now(), object(2, 'ircbooks/7/y.epub'));
    expect(stored.objectKey).toBe('bookorbit/books/9/pub/y.epub');
    expect(provider.putFile.mock.calls[0][0]).toBe('bookorbit/books/9/pub/y.epub');
  });
});

describe('BookFileSyncService after write-back changed a file', () => {
  it('uploads the rewritten file right away', async () => {
    const { service, repo, provider } = setup();
    const dir = await mkdtemp(join(tmpdir(), 'sync-'));
    const path = join(dir, 'y.epub');
    await writeFile(path, 'new');
    const row = { id: 2, bookId: 9, publicId: 'pub', absolutePath: path, format: 'epub', role: 'primary', object: object(2, 'ircbooks/7/y.epub') };
    repo.findFilesForBook.mockResolvedValue([row]);
    repo.findFilesByPaths.mockResolvedValue([row]);

    await service.uploadAfterLocalChange(9);
    expect(provider.putFile.mock.calls[0][0]).toBe('bookorbit/books/9/pub/y.epub');
    expect(repo.upsertObject).toHaveBeenCalledWith(expect.objectContaining({ bookFileId: 2, objectKey: 'bookorbit/books/9/pub/y.epub' }));
  });

  it('leaves a failed upload to the next sync pass instead of throwing', async () => {
    const { service, repo } = setup();
    repo.findFilesForBook.mockRejectedValue(new Error('db down'));

    await expect(service.uploadAfterLocalChange(9)).resolves.toBeUndefined();
  });
});
