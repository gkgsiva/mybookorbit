import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerCloudHooks, type CloudHooks } from '../../common/cloud-hooks';
import { FileLockService } from '../../common/services/file-lock.service';
import { BookCoverStore } from '../book-cover-store/book-cover-store.service';
import { AppDataMirrorService } from './app-data-mirror.service';
import type { CloudStorageSettings } from './cloud-storage.settings';
import { LocalCacheService } from './local-cache.service';
import { FilesystemStorageProvider } from './providers/filesystem-storage.provider';

const BASE = 'siva/data/';
const STORED_AT = new Date('2026-01-02T03:04:05.000Z');

describe('AppDataMirrorService', () => {
  let root: string;
  let appData: string;
  let provider: FilesystemStorageProvider;
  let cache: LocalCacheService;
  let mirror: AppDataMirrorService;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'app-data-mirror-'));
    appData = join(root, 'data');
    provider = new FilesystemStorageProvider(join(root, 'bucket'));
    vi.spyOn(provider, 'list');
    vi.spyOn(provider, 'downloadToFile');
    const settings = { enabled: true, config: { baseFolder: BASE, cacheMaxBytes: 1e9 } } as unknown as CloudStorageSettings;
    cache = new LocalCacheService(settings as never);
    mirror = new AppDataMirrorService(settings, cache, {} as never, { get: () => appData } as never, provider);
  });

  afterEach(async () => {
    registerCloudHooks(null);
    await rm(root, { recursive: true, force: true });
  });

  const local = (path: string) => join(appData, ...path.split('/'));
  const calls = () => ({ list: vi.mocked(provider.list).mock.calls.length, get: vi.mocked(provider.downloadToFile).mock.calls.length });

  async function store(path: string, content = path): Promise<void> {
    const file = join(root, 'bucket', BASE, 'appdata', ...path.split('/'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
    await utimes(file, STORED_AT, STORED_AT);
  }

  async function storeCover(bookId: number, thumbnail = true): Promise<void> {
    await store(`covers/${bookId}/ebook/cover_extracted.jpg`);
    await store(`covers/${bookId}/ebook/display.jpg`);
    if (thumbnail) await store(`covers/${bookId}/ebook/thumbnail.jpg`);
  }

  const hydrateThumbnail = (bookId: number) => mirror.hydrateFile(local(`covers/${bookId}/ebook/thumbnail.jpg`), local(`covers/${bookId}`));

  it('fetches one file with one request and keeps its stored time', async () => {
    await storeCover(7);

    await hydrateThumbnail(7);
    await hydrateThumbnail(7);

    expect(calls()).toEqual({ list: 0, get: 1 });
    expect((await stat(local('covers/7/ebook/thumbnail.jpg'))).mtimeMs).toBe(STORED_AT.getTime());
    await expect(stat(local('covers/7/ebook/cover_extracted.jpg'))).rejects.toThrow('ENOENT');
  });

  it('does not upload or delete anything for a folder fetched in part', async () => {
    await storeCover(7);
    await hydrateThumbnail(7);

    await expect(mirror.syncPass()).resolves.toEqual({ uploaded: 0, deleted: 0, failed: 0 });
  });

  it('fetches only what is missing when the whole folder is needed later', async () => {
    await storeCover(7);
    await hydrateThumbnail(7);

    await mirror.hydrateDir(local('covers/7'));

    expect(calls()).toEqual({ list: 1, get: 3 });
    await expect(readFile(local('covers/7/ebook/cover_extracted.jpg'), 'utf8')).resolves.toBe('covers/7/ebook/cover_extracted.jpg');
  });

  it('brings in the whole folder when the file is not stored', async () => {
    await storeCover(7, false);

    await hydrateThumbnail(7);

    await expect(stat(local('covers/7/ebook/cover_extracted.jpg'))).resolves.toBeDefined();
  });

  it('reports a storage failure', async () => {
    vi.mocked(provider.downloadToFile).mockRejectedValue(new Error('storage down'));
    vi.mocked(provider.list).mockRejectedValue(new Error('storage down'));

    await expect(hydrateThumbnail(7)).rejects.toThrow('storage down');
  });

  it('fetches a file again after it was evicted', async () => {
    await storeCover(7);
    await hydrateThumbnail(7);
    await rm(local('covers/7/ebook/thumbnail.jpg'));

    await hydrateThumbnail(7);

    expect(calls()).toEqual({ list: 0, get: 2 });
  });

  it('makes a folder fetch wait for a file on its way, so a later write is not overwritten', async () => {
    await storeCover(7);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const download = FilesystemStorageProvider.prototype.downloadToFile.bind(provider);
    vi.mocked(provider.downloadToFile).mockImplementationOnce(async (key, path) => {
      await gate;
      return download(key, path);
    });

    const thumbnail = hydrateThumbnail(7);
    const write = mirror.hydrateDir(local('covers/7')).then(() => writeFile(local('covers/7/ebook/thumbnail.jpg'), 'new'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    open();
    await Promise.all([thumbnail, write]);

    await expect(readFile(local('covers/7/ebook/thumbnail.jpg'), 'utf8')).resolves.toBe('new');
  });

  describe('through the cover store', () => {
    const slot = (bookId: number) => ({ bookId, medium: 'ebook', source: 'extracted', origin: 'embedded', updatedAt: STORED_AT, dormantSince: null });

    function coverStore(slotted = true): BookCoverStore {
      registerCloudHooks({
        hydrateAppDataDir: (dir) => mirror.hydrateDir(dir),
        hydrateAppDataFile: (path, dir) => mirror.hydrateFile(path, dir),
      } as CloudHooks);
      const repository = {
        findContext: vi.fn((bookId: number) =>
          Promise.resolve({
            bookId,
            coverAspectRatio: '2/3',
            media: { hasEbook: true, hasAudio: false },
            files: [],
            lockedFields: [],
            slots: slotted ? [slot(bookId)] : [],
          }),
        ),
        importSlotWithoutStamp: vi.fn(),
        copyCoverLockToAudio: vi.fn(),
      };
      return new BookCoverStore(
        { getOrThrow: () => appData } as never,
        repository as never,
        { emitChanged: vi.fn() } as never,
        new FileLockService(),
      );
    }

    it('needs one request per book for a page of thumbnails', async () => {
      const bookIds = Array.from({ length: 50 }, (_, index) => index + 1);
      for (const bookId of bookIds) await storeCover(bookId);
      const covers = coverStore();

      const paths = await Promise.all(bookIds.map((bookId) => covers.resolve(bookId, { variant: 'thumbnail' })));

      expect(paths).toEqual(bookIds.map((bookId) => local(`covers/${bookId}/ebook/thumbnail.jpg`)));
      expect(calls()).toEqual({ list: 0, get: 50 });
    });

    it('still fetches the folder for a full cover', async () => {
      await storeCover(7);

      await expect(coverStore().resolve(7, { variant: 'cover' })).resolves.toBe(local('covers/7/ebook/cover_extracted.jpg'));
    });

    it('fetches the folder of a book without slots, which may hold a legacy cover', async () => {
      await store('covers/7/cover.jpg');
      const covers = coverStore(false);

      await covers.resolve(7, { variant: 'thumbnail' });

      expect(vi.mocked(provider.list)).toHaveBeenCalled();
    });
  });
});
