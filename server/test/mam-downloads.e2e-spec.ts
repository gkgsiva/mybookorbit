const cloudRoot = vi.hoisted(() => {
  const { mkdtempSync } = process.getBuiltinModule('node:fs');
  const { tmpdir } = process.getBuiltinModule('node:os');
  const { join } = process.getBuiltinModule('node:path');
  const requireFromHere = process.getBuiltinModule('node:module').createRequire(__filename);
  const root = mkdtempSync(join(tmpdir(), 'mam-e2e-'));
  process.env.FFPROBE_PATH ??= (requireFromHere('@ffprobe-installer/ffprobe') as { path: string }).path;
  process.env.STORAGE_DRIVER = process.env.E2E_STORAGE_DRIVER ?? 'filesystem';
  process.env.STORAGE_FILESYSTEM_ROOT = join(root, 'bucket');
  process.env.S3_BASE_FOLDER = `mam-${Date.now()}/data`;
  process.env.LIBRARY_BROWSE_ROOT = join(root, 'libraries');
  process.env.TMP_DIR = join(root, 'tmp');
  return root;
});

import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { text } from 'stream/consumers';
import { eq } from 'drizzle-orm';
import { vi } from 'vitest';

import { Permission, type BookSources, type MamDownloadStatus, type MamSearch, type MamSwitchState, type NotificationPage } from '@bookorbit/types';
import { readConfig } from '../../workers/mam-helper/src/config';
import { Helper } from '../../workers/mam-helper/src/helper';
import { Mam } from '../../workers/mam-helper/src/mam';
import { Qbittorrent } from '../../workers/mam-helper/src/qbittorrent';
import { S3Store } from '../../workers/mam-helper/src/s3-store';
import type { Store } from '../../workers/mam-helper/src/store';
import { parseTorrent } from '../../workers/mam-helper/src/torrent';
import { fakeMam, fakeQbittorrent, makeTorrent, type FakeMam, type FakeQbittorrent } from '../../workers/mam-helper/test/fakes';
import * as schema from '../src/db/schema';
import { STORAGE_PROVIDER, type StorageProvider } from '../src/modules/cloud-storage/providers/storage-provider';
import { createEpubFixture } from './e2e/metadata-write/metadata-write-fixture-builder';
import {
  authHeader,
  closeReaderStateIsolationE2EContext,
  createReaderStateIsolationE2EContext,
  createUserAndLogin,
  type ReaderStateIsolationE2EContext,
} from './e2e/reader-state-isolation/reader-state-isolation-harness';

const SCENARIO_TIMEOUT_MS = 120_000;
const WAIT = { timeout: 20_000, interval: 100 };

/** The helper on the server's local stand-in for a bucket. With E2E_STORAGE_DRIVER=s3 it uses its own S3 code. */
function localStore(storage: StorageProvider, folder: string): Store {
  const keyOf = (name: string) => `${folder}${name}`;
  return {
    read: async (name) => ((await storage.head(keyOf(name))) ? text(await storage.getStream(keyOf(name))) : null),
    write: async (name, content) => {
      const path = join(cloudRoot, 'work', `write-${Math.random()}`);
      await writeFile(path, content);
      await storage.putFile(keyOf(name), path, 'application/json');
    },
    upload: async (name, path) => void (await storage.putFile(keyOf(name), path, 'application/octet-stream')),
    remove: (name) => storage.delete([keyOf(name)]),
    list: async (prefix) =>
      (await storage.list(keyOf(prefix))).objects.map(({ key, lastModified }) => ({
        name: key.slice(folder.length),
        modifiedAt: lastModified?.getTime() ?? 0,
      })),
  };
}

describe('MyAnonamouse downloads (e2e)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  const folder = `${process.env.S3_BASE_FOLDER}/downloads/`;
  let ctx!: ReaderStateIsolationE2EContext;
  let storage!: StorageProvider;
  let mam!: FakeMam;
  let qb!: FakeQbittorrent;
  let helping: NodeJS.Timeout | null = null;
  const libraryName = `Mam ${Date.now()}`;
  let library!: number;

  function startHelper(): void {
    let store = localStore(storage, folder);
    if (storage.driver === 's3') {
      const config = readConfig({ ...process.env, MAM_ID: 'session', QBITTORRENT_URL: qb.url });
      store = new S3Store(config.s3, config.folder);
    }
    const helper = new Helper({
      store,
      mam: new Mam(mam.url, 'session', join(cloudRoot, 'helper')),
      qbittorrent: new Qbittorrent({ url: qb.url, username: 'siva', password: 'pw', category: 'books' }),
      stepMs: 300,
    });
    const round = async () => {
      await helper.tick().catch(() => undefined);
      if (helping !== null) helping = setTimeout(() => void round(), 100);
    };
    helping = setTimeout(() => void round(), 0);
  }

  beforeAll(async () => {
    for (const name of ['libraries', 'work']) await mkdir(join(cloudRoot, name), { recursive: true });
    ctx = await createReaderStateIsolationE2EContext({ realMetadata: true, multipart: true });
    await ctx.db.delete(schema.appSettings).where(eq(schema.appSettings.key, 'mam_downloads_enabled'));
    storage = ctx.app.get<StorageProvider>(STORAGE_PROVIDER, { strict: false });
    mam = await fakeMam('session');
    qb = await fakeQbittorrent(join(cloudRoot, 'qbittorrent'), 'siva', 'pw');
    startHelper();
    library = (await call<{ id: number }>('POST', '/libraries', { name: libraryName, icon: 'book', organizationMode: 'book_per_folder' }, 201)).id;
  }, SCENARIO_TIMEOUT_MS);

  afterAll(async () => {
    if (helping) clearTimeout(helping);
    helping = null;
    if (ctx) await closeReaderStateIsolationE2EContext(ctx);
    mam?.close();
    qb?.close();
    await rm(cloudRoot, { recursive: true, force: true });
  });

  async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: Record<string, unknown>, status = 200): Promise<T> {
    const response = await ctx.app.inject({ method, url: `/api/v1${url}`, headers: authHeader(ctx.adminToken), payload });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body ? response.json() : undefined) as T;
  }

  async function addBook(title: string): Promise<number> {
    return (await call<{ bookId: number }>('POST', '/books/metadata-only', { libraryId: library, title, authors: ['Frank Herbert'] }, 201)).bookId;
  }

  async function epub(title: string): Promise<Buffer> {
    return readFile(await createEpubFixture(join(cloudRoot, 'work'), `${title}.epub`, { title, uid: title }));
  }

  async function searchFor(bookId: number): Promise<MamSearch> {
    const { id } = await call<MamSearch>('POST', `/book-sources/books/${bookId}/mam/searches`, {}, 202);
    return vi.waitFor(async () => {
      const search = await call<MamSearch>('GET', `/book-sources/books/${bookId}/mam/searches/${id}`);
      expect(search.state).not.toBe('waiting');
      return search;
    }, WAIT);
  }

  const status = async (bookId: number) => (await call<MamDownloadStatus>('GET', `/book-sources/books/${bookId}/mam/download`)).download;
  const reaches = (bookId: number, state: string) => vi.waitFor(async () => expect((await status(bookId))?.state).toBe(state), WAIT);
  /** Asks for the status meanwhile, as an open page does; without that the server looks every minute. */
  const isAdded = (bookId: number) => vi.waitFor(async () => expect(await status(bookId)).toBeNull(), WAIT);
  const filesOf = (bookId: number) => ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, bookId));
  const leftovers = async () => (await storage.list(folder)).objects.map(({ key }) => key.slice(folder.length)).filter((name) => name !== 'ring');

  function offer(id: number, title: string, torrentFolder: string | null, files: Record<string, Buffer>): string {
    mam.rows = [{ id, title, author_info: '{"1":"Frank Herbert"}', filetype: 'epub', size: '1 MiB', seeders: '4', free: 0, vip: 0 }];
    const torrent = makeTorrent(torrentFolder, files);
    mam.torrents.set(id, torrent);
    return parseTorrent(torrent).hash;
  }

  it('is off until an administrator turns it on, and asks nothing of the helper meanwhile', async () => {
    const bookId = await addBook('Off');
    const manager = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload, Permission.ManageLibraries] });
    expect(await call<MamSwitchState>('GET', '/book-sources/mam')).toEqual({ available: true, enabled: false });
    expect((await call<BookSources>('GET', '/book-sources')).mamEnabled).toBe(false);
    await call('POST', `/book-sources/books/${bookId}/mam/searches`, {}, 503);
    expect(await leftovers()).toEqual([]);
    expect(mam.searches).toHaveLength(0);

    const headers = authHeader(manager.accessToken);
    const refused = await ctx.app.inject({ method: 'PUT', url: '/api/v1/book-sources/mam', headers, payload: { enabled: true } });
    expect(refused.statusCode).toBe(403);
    expect(await call<MamSwitchState>('PUT', '/book-sources/mam', { enabled: true })).toEqual({ available: true, enabled: true });
  });

  it('is there only for people who manage libraries', async () => {
    expect((await call<BookSources>('GET', '/book-sources')).mamEnabled).toBe(true);
    const bookId = await addBook('Private');
    const reader = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    const url = `/api/v1/book-sources/books/${bookId}/mam`;
    for (const [method, path] of [
      ['GET', '/download'],
      ['POST', '/searches'],
      ['POST', '/download'],
      ['DELETE', '/download'],
    ] as const) {
      const response = await ctx.app.inject({ method, url: `${url}${path}`, headers: authHeader(reader.accessToken) });
      expect(response.statusCode).toBe(403);
    }
  });

  it('gets a book from the search to its folder', async () => {
    const bookId = await addBook('Dune');
    const book = await epub('Dune');
    const hash = offer(11, 'Dune', null, { 'Frank Herbert - Dune.epub': book });
    const search = await searchFor(bookId);
    expect(search).toMatchObject({ state: 'done', results: [{ id: 11, authors: ['Frank Herbert'] }], account: { wedges: 2 } });
    expect(mam.searches.at(-1)!.tor.text).toBe('Frank Herbert Dune');

    const wanted = { searchId: search.id, torrentId: 11, useWedge: true };
    await call('POST', `/book-sources/books/${bookId}/mam/download`, wanted, 202);
    await call('POST', `/book-sources/books/${bookId}/mam/download`, wanted, 409);
    await vi.waitFor(async () => expect(await status(bookId)).toMatchObject({ state: 'downloading', percent: 50, seeders: 7 }), WAIT);
    expect(mam.wedges).toBe(1);

    await qb.finish(hash, [book]);
    await isAdded(bookId);
    const [file] = await filesOf(bookId);
    expect(file.format).toBe('epub');
    await vi.waitFor(async () => expect(await leftovers()).toEqual([]), WAIT);
    const stored = (await storage.list(`${process.env.S3_BASE_FOLDER}/libraries/${libraryName}/`)).objects.map(({ key }) => key);
    expect(stored.some((key) => key.includes(`[${bookId}]/`) && key.endsWith('.epub'))).toBe(true);
  });

  it('takes the right book out of a series, and asks when it is not clear', async () => {
    const files = { 'Frank Herbert - Dune Messiah.epub': await epub('Messiah'), 'Frank Herbert - Children of Dune.epub': await epub('Children') };
    const clear = await addBook('Children of Dune');
    const unclear = await addBook('Heretics');
    const hash = offer(12, 'Dune series', 'Dune', files);
    for (const bookId of [clear, unclear]) {
      const { id } = await searchFor(bookId);
      await call('POST', `/book-sources/books/${bookId}/mam/download`, { searchId: id, torrentId: 12 }, 202);
    }
    await reaches(unclear, 'choose');
    await qb.finish(hash, Object.values(files));
    await isAdded(clear);
    expect(await filesOf(clear)).toHaveLength(1);
    const path = (await status(unclear))!.files[0].path;
    await call('POST', `/book-sources/books/${unclear}/mam/download/file`, { path: 'nope' }, 404);
    await call('POST', `/book-sources/books/${unclear}/mam/download/file`, { path }, 204);
    await isAdded(unclear);
    expect(await filesOf(unclear)).toHaveLength(1);
  });

  it('says why a torrent was not used, until that is dismissed', async () => {
    const bookId = await addBook('Audio');
    offer(13, 'Audio', 'Audio', { '01.mp3': Buffer.from('x') });
    const { id } = await searchFor(bookId);
    await call('POST', `/book-sources/books/${bookId}/mam/download`, { searchId: id, torrentId: 13 }, 202);
    await reaches(bookId, 'error');
    expect((await status(bookId))!.error).toMatch(/no ebook/);
    await call('DELETE', `/book-sources/books/${bookId}/mam/download`, undefined, 204);
    expect(await status(bookId)).toBeNull();
  });

  it('has told the user about each of them once', async () => {
    const { items } = await call<NotificationPage>('GET', '/notifications?limit=100');
    const told = items.filter((item) => item.type.startsWith('book_download_')).map((item) => item.title);
    expect(told.sort()).toEqual([
      'Choose a file: Heretics',
      'Download failed: Audio',
      'Ready to read: Children of Dune',
      'Ready to read: Dune',
      'Ready to read: Heretics',
    ]);
  });

  it('can be turned off again', async () => {
    const bookId = await addBook('Stopped');
    await call('PUT', '/book-sources/mam', { enabled: false });
    await call('GET', `/book-sources/books/${bookId}/mam/download`, undefined, 503);
    expect((await call<BookSources>('GET', '/book-sources')).mamEnabled).toBe(false);
  });
});
