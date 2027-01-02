import { execFile } from 'child_process';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { createServer, type Server } from 'https';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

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
      certificate: null,
    });
    expect(readServerFilesConfig({ ...KEYS })).toBeNull();
    expect(readServerFilesConfig({ ...KEYS, BOOK_SERVER_URL: 'books.example.com' })).toBeNull();
    expect(readServerFilesConfig({ BOOK_SERVER_URL: 'https://books.example.com' })).toBeNull();
  });
});

describe('a server reached by its IP address', () => {
  let dir: string;
  let server: Server;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'book-server-'));
    const make = '-x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj /CN=book-server -addext subjectAltName=IP:127.0.0.1';
    await promisify(execFile)('openssl', ['req', ...make.split(' '), '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')]);
    const xml = '<ListBucketResult><Contents><Key>Dune.epub</Key><Size>3</Size></Contents></ListBucketResult>';
    const [key, cert] = await Promise.all([readFile(join(dir, 'key.pem')), readFile(join(dir, 'cert.pem'))]);
    server = createServer({ key, cert }, (_request, response) => response.end(xml));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });

  afterAll(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });

  function browse(certificate?: string) {
    const url = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const store = createServerFilesStore(readServerFilesConfig({ ...KEYS, BOOK_SERVER_URL: url, BOOK_SERVER_CERT: certificate }));
    return new ServerFilesService(settings, store).browse('');
  }

  it('is trusted by the certificate it was given, as text or base64, and by no other', async () => {
    const certificate = await readFile(join(dir, 'cert.pem'));
    for (const value of [certificate.toString(), certificate.toString('base64')]) {
      expect((await browse(value)).files).toEqual([{ key: 'Dune.epub', size: 3 }]);
    }
    await expect(browse()).rejects.toMatchObject({ status: 503 });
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
    const store = createServerFilesStore({ url: 'http://127.0.0.1:9', accessKey: 'key', secretKey: 'secret', certificate: null });
    const service = new ServerFilesService(settings, store);
    await expect(service.browse('')).rejects.toMatchObject({ status: 503 });
    await expect(service.all()).rejects.toMatchObject({ status: 503 });
  });
});
