import type { CloudStorageSettings } from './cloud-storage.settings';
import type { StorageProvider } from './providers/storage-provider';
import { readServerFilesConfig } from './server-files.config';
import { createServerFilesStore, ServerFilesService } from './server-files.service';

const settings = {} as CloudStorageSettings;
const KEYS = { BOOK_SERVER_ACCESS_KEY: 'key', BOOK_SERVER_SECRET_KEY: ' secret ' };

describe('readServerFilesConfig', () => {
  it('needs a web address and both keys', () => {
    expect(readServerFilesConfig({ ...KEYS, BOOK_SERVER_URL: 'https://books.example.com/' })).toEqual({
      url: 'https://books.example.com',
      accessKey: 'key',
      secretKey: 'secret',
    });
    expect(readServerFilesConfig({ ...KEYS })).toBeNull();
    expect(readServerFilesConfig({ ...KEYS, BOOK_SERVER_URL: 'books.example.com' })).toBeNull();
    expect(readServerFilesConfig({ BOOK_SERVER_URL: 'https://books.example.com' })).toBeNull();
  });
});

describe('ServerFilesService', () => {
  it('is off without a server', async () => {
    const service = new ServerFilesService(settings, createServerFilesStore(null));
    expect(service.enabled()).toBe(false);
    await expect(service.browse('')).rejects.toThrow('No book server is set up');
  });

  it('shows every folder, but only finished book files', async () => {
    const keys = ['a/Dune.epub', 'a/Dune.epub.!qB', 'a/Dune.torrent', 'a/cover.jpg'];
    const listFolder = vi.fn(() => Promise.resolve({ folders: ['b'], objects: keys.map((key) => ({ key, size: 1 })), nextToken: null }));
    const service = new ServerFilesService(settings, { listFolder } as unknown as StorageProvider);
    expect(await service.browse('a/')).toEqual({ folders: ['b'], files: [{ key: 'a/Dune.epub', size: 1 }], truncated: false });
  });

  it('says so when the server does not answer', async () => {
    const store = createServerFilesStore({ url: 'http://127.0.0.1:9', accessKey: 'key', secretKey: 'secret' });
    const service = new ServerFilesService(settings, store);
    await expect(service.browse('')).rejects.toMatchObject({ status: 503 });
    await expect(service.all()).rejects.toMatchObject({ status: 503 });
  });
});
