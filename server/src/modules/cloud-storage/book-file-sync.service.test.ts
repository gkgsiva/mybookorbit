import { mkdtemp, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

import type { BookFileObjectsRepository } from './book-file-objects.repository';
import { BookFileSyncService } from './book-file-sync.service';
import type { CloudStorageSettings } from './cloud-storage.settings';
import { LocalCacheService } from './local-cache.service';
import type { StorageProvider } from './providers/storage-provider';
import type { StorageFoldersRepository } from './storage-folders.repository';
import type { StorageFoldersService } from './storage-folders.service';

const BASE = 'siva/data/';
const BOOK_FOLDER = `${BASE}libraries/Fiction/Dune [9]/`;

function setup() {
  const settings = { enabled: true, config: { baseFolder: BASE, cacheMaxBytes: 1e9 } } as unknown as CloudStorageSettings;
  const repo = {
    findOrphans: vi.fn().mockResolvedValue([]),
    deleteObjects: vi.fn(),
    upsertObject: vi.fn(),
    findFilesForBook: vi.fn(),
    findFilesByPaths: vi.fn(),
    findObject: vi.fn(),
    findByKey: vi.fn().mockResolvedValue(null),
  };
  const provider = {
    delete: vi.fn().mockResolvedValue(undefined),
    head: vi.fn().mockResolvedValue(null),
    putFile: vi.fn((key: string) => Promise.resolve({ key, size: 3, etag: 'e', lastModified: null })),
    copy: vi.fn((_from: string, key: string) => Promise.resolve({ key, size: 3, etag: 'e2', lastModified: null })),
  };
  const folder = { bookId: 9, libraryId: 1, folderName: 'Dune [9]', libraryFolderName: 'Fiction', ready: true };
  const folders = {
    ensureBookFolder: vi.fn().mockResolvedValue(folder),
    keyOf: (row: { libraryFolderName: string; folderName: string }) => `${BASE}libraries/${row.libraryFolderName}/${row.folderName}/`,
    deleteFolders: vi.fn().mockResolvedValue(undefined),
  };
  const folderRepo = {
    findBookFolder: vi.fn().mockResolvedValue(folder),
    libraryFolderStates: vi.fn().mockResolvedValue([]),
    findOrphanBookFolders: vi.fn().mockResolvedValue([]),
    deleteBookFolders: vi.fn(),
    deleteLibraryFolders: vi.fn(),
  };
  const service = new BookFileSyncService(
    settings,
    repo as unknown as BookFileObjectsRepository,
    new LocalCacheService(settings),
    folders as unknown as StorageFoldersService,
    folderRepo as unknown as StorageFoldersRepository,
    provider as unknown as StorageProvider,
  );
  return { service, repo, provider, folders, folderRepo, folder };
}

async function localFile(name = 'y.epub') {
  const dir = await mkdtemp(join(tmpdir(), 'sync-'));
  const path = join(dir, name);
  await writeFile(path, 'new');
  return { path, row: { id: 2, bookId: 9, bookFolderPath: dir, absolutePath: path, format: 'epub', role: 'primary', object: null } };
}

const object = (bookFileId: number, objectKey: string) => ({ bookFileId, objectKey, contentType: null }) as never;

describe('BookFileSyncService uploads', () => {
  it("stores a file in its book's folder", async () => {
    const { service } = setup();
    const { path, row } = await localFile();
    expect((await service.upload(row, path, 3, Date.now(), null)).objectKey).toBe(`${BOOK_FOLDER}y.epub`);
  });

  it('writes a changed file over its own object', async () => {
    const { service, provider } = setup();
    const { path, row } = await localFile();
    const stored = await service.upload(row, path, 3, Date.now(), object(2, `${BOOK_FOLDER}first name.epub`));
    expect(stored.objectKey).toBe(`${BOOK_FOLDER}first name.epub`);
    expect(provider.delete).not.toHaveBeenCalled();
  });

  it('leaves a file BookOrbit does not know alone and takes the next free name', async () => {
    const { service, provider } = setup();
    provider.head.mockImplementation((key: string) => Promise.resolve(key === `${BOOK_FOLDER}y.epub` ? { key } : null));
    const { path, row } = await localFile();
    expect((await service.upload(row, path, 3, Date.now(), null)).objectKey).toBe(`${BOOK_FOLDER}y (2).epub`);
  });

  it('never deletes an old object outside the libraries folder', async () => {
    const { service, provider } = setup();
    const { path, row } = await localFile();
    await service.upload(row, path, 3, Date.now(), object(2, 'bookorbit/books/9/pub/y.epub'));
    expect(provider.delete).not.toHaveBeenCalled();
  });

  it('uploads a rewritten file right away, and leaves a failure to the next sync pass', async () => {
    const { service, repo } = setup();
    const { row } = await localFile();
    repo.findFilesForBook.mockResolvedValueOnce([row]);
    repo.findFilesByPaths.mockResolvedValueOnce([row]);
    await service.uploadAfterLocalChange(9);
    expect(repo.upsertObject).toHaveBeenCalledWith(expect.objectContaining({ bookFileId: 2, objectKey: `${BOOK_FOLDER}y.epub` }));

    repo.findFilesForBook.mockRejectedValueOnce(new Error('db down'));
    await expect(service.uploadAfterLocalChange(9)).resolves.toBeUndefined();
  });

  it('takes back a stored file whose book was refused, but not one that was there before', async () => {
    const { service, provider } = setup();
    const { path, row } = await localFile();
    const uploaded = await service.storeNewFile(9, row.bookFolderPath, path);
    await service.discardNewFile(uploaded!);
    expect(provider.delete).toHaveBeenCalledWith([`${BOOK_FOLDER}y.epub`]);

    provider.delete.mockClear();
    const found = await service.storeNewFile(9, row.bookFolderPath, path, {
      key: `${BOOK_FOLDER}copied.epub`,
      size: 3,
      etag: 'x',
      lastModified: null,
    });
    expect(found!.object.objectKey).toBe(`${BOOK_FOLDER}copied.epub`);
    await service.discardNewFile(found!);
    expect(provider.delete).not.toHaveBeenCalled();
  });
});

describe('BookFileSyncService moves', () => {
  it('copies files to the new folder before it removes the old ones', async () => {
    const { service, repo, provider, folders, folderRepo, folder } = setup();
    folderRepo.findBookFolder.mockResolvedValue({ ...folder, libraryFolderName: 'Old' });
    const { row } = await localFile();
    const oldKey = `${BASE}libraries/Old/Dune [9]/y.epub`;
    repo.findFilesForBook.mockResolvedValue([row]);
    repo.findObject.mockResolvedValue(object(2, oldKey));

    expect(await service.placeBook(9)).toBe(1);
    expect(provider.copy).toHaveBeenCalledWith(oldKey, `${BOOK_FOLDER}y.epub`, 'application/epub+zip');
    expect(provider.copy.mock.invocationCallOrder[0]).toBeLessThan(repo.upsertObject.mock.invocationCallOrder[0]);
    expect(repo.upsertObject.mock.invocationCallOrder[0]).toBeLessThan(provider.delete.mock.invocationCallOrder[0]);
    expect(folders.deleteFolders).toHaveBeenCalledWith([`${BASE}libraries/Old/Dune [9]/`]);
  });

  it('keeps the original when the copy fails', async () => {
    const { service, repo, provider } = setup();
    const { row } = await localFile();
    repo.findFilesForBook.mockResolvedValue([row]);
    repo.findObject.mockResolvedValue(object(2, `${BASE}libraries/Old/Dune [9]/y.epub`));
    provider.copy.mockRejectedValueOnce(new Error('copy failed'));

    expect(await service.placeBooks([9])).toBe(0);
    expect(provider.delete).not.toHaveBeenCalled();
    expect(repo.upsertObject).not.toHaveBeenCalled();
  });
});

describe('BookFileSyncService sweep', () => {
  const states = [
    { libraryId: 1, folderName: 'Live', exists: true, deleteFiles: false },
    { libraryId: 2, folderName: 'Kept', exists: false, deleteFiles: false },
    { libraryId: 3, folderName: 'Dropped', exists: false, deleteFiles: true },
  ];

  it('deletes files of deleted books, but none of a library deleted without its files or outside the base folder', async () => {
    const { service, repo, provider, folderRepo } = setup();
    folderRepo.libraryFolderStates.mockResolvedValue(states);
    const key = (library: string) => `${BASE}libraries/${library}/Book [5]/a.epub`;
    repo.findOrphans.mockResolvedValueOnce([
      object(1, key('Live')),
      object(2, key('Kept')),
      object(3, key('Dropped')),
      object(4, 'bookorbit/books/1/a/x.epub'),
    ]);

    expect(await service.sweepOrphans()).toBe(2);
    expect(provider.delete).toHaveBeenCalledWith([key('Live'), key('Dropped')]);
    expect(repo.deleteObjects).toHaveBeenCalledWith([1, 2, 3, 4]);
    expect(folderRepo.deleteLibraryFolders).toHaveBeenCalledWith([3]);
  });

  it('does not take a library whose name starts the same for the deleted one', async () => {
    const { service, repo, provider, folderRepo } = setup();
    folderRepo.libraryFolderStates.mockResolvedValue([{ libraryId: 3, folderName: 'Sci', exists: false, deleteFiles: true }]);
    repo.findOrphans.mockResolvedValueOnce([object(1, `${BASE}libraries/Sci Fi/B [1]/a.epub`)]);
    expect(await service.sweepOrphans()).toBe(0);
    expect(provider.delete).not.toHaveBeenCalled();
  });
});
