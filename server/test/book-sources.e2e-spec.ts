const cloudRoot = vi.hoisted(() => {
  const { mkdtempSync } = process.getBuiltinModule('node:fs');
  const { tmpdir } = process.getBuiltinModule('node:os');
  const { join } = process.getBuiltinModule('node:path');
  const requireFromHere = process.getBuiltinModule('node:module').createRequire(__filename);
  const root = mkdtempSync(join(tmpdir(), 'book-sources-e2e-'));
  process.env.FFPROBE_PATH ??= (requireFromHere('@ffprobe-installer/ffprobe') as { path: string }).path;
  // E2E_STORAGE_DRIVER=s3 runs the same scenarios against an S3 server named by the usual S3 variables.
  process.env.STORAGE_DRIVER = process.env.E2E_STORAGE_DRIVER ?? 'filesystem';
  process.env.STORAGE_FILESYSTEM_ROOT = join(root, 'bucket');
  process.env.S3_BASE_FOLDER = `/sources-${Date.now()}/data`;
  process.env.LIBRARY_BROWSE_ROOT = join(root, 'libraries');
  process.env.TMP_DIR = join(root, 'tmp');
  process.env.IRC_DOWNLOAD_DIR = join(root, 'irc');
  process.env.IRC_HOST = '127.0.0.1';
  process.env.IRC_SEARCH_GAP = '1';
  process.env.BOOK_SERVER_ACCESS_KEY = 'testkey';
  process.env.BOOK_SERVER_SECRET_KEY = 'testsecret123';
  process.env.SCURRY_URL = 'http://nas.local:3000/scurry/';
  return root;
});

import { randomUUID } from 'crypto';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import type { Server } from 'net';
import { join } from 'path';
import { eq } from 'drizzle-orm';
import { vi } from 'vitest';

import {
  Permission,
  type AutoMatchState,
  type BooksWithoutFilePage,
  type BucketCopyStatus,
  type BucketFile,
  type BucketFileSuggestion,
  type BucketFolderPage,
  type BucketMatchRun,
  type CloudBookFolder,
  type IrcJobView,
} from '@bookorbit/types';
import * as schema from '../src/db/schema';
import { bucketAutoMatchLibraries } from '../src/db/cloud-schema';
import { AutoMatchService } from '../src/modules/book-sources/auto-match.service';
import { STORAGE_PROVIDER, type StorageProvider } from '../src/modules/cloud-storage/providers/storage-provider';
import { startBookServer } from './e2e/book-server/fake-book-server';
import { fakeIrc } from './e2e/irc/fake-irc';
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

describe('book sources (e2e)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  const old = `old-library-${randomUUID().slice(0, 8)}/`;
  const ircServers: Server[] = [];
  let ctx!: ReaderStateIsolationE2EContext;
  let storage!: StorageProvider;
  let base!: string;
  let bookServer!: Awaited<ReturnType<typeof startBookServer>>;

  beforeAll(async () => {
    const workDir = join(cloudRoot, 'work');
    await mkdir(join(cloudRoot, 'libraries'), { recursive: true });
    await mkdir(workDir, { recursive: true });
    const book = await readFile(await createEpubFixture(workDir, 'irc.epub', { title: 'Mistborn', uid: 'irc' }));
    process.env.IRC_PORT = String((await fakeIrc(ircServers, { book })).port);
    await mkdir(join(cloudRoot, 'server', 'books'), { recursive: true });
    bookServer = await startBookServer(join(cloudRoot, 'server'), 'testkey', 'testsecret123');
    process.env.BOOK_SERVER_URL = bookServer.url;
    ctx = await createReaderStateIsolationE2EContext({ realMetadata: true, multipart: true });
    storage = ctx.app.get<StorageProvider>(STORAGE_PROVIDER, { strict: false });
    base = process.env.S3_BASE_FOLDER!.slice(1);
  }, SCENARIO_TIMEOUT_MS);

  afterAll(async () => {
    if (ctx) await closeReaderStateIsolationE2EContext(ctx);
    bookServer?.stop();
    for (const server of ircServers) server.close();
    await rm(cloudRoot, { recursive: true, force: true });
  });

  async function call<T>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: Record<string, unknown>, status = 200): Promise<T> {
    const response = await ctx.app.inject({ method, url: `/api/v1${url}`, headers: authHeader(ctx.adminToken), payload });
    expect(response.statusCode, response.body).toBe(status);
    return response.json<T>();
  }

  async function createLibrary(): Promise<number> {
    const library = { name: `Library ${randomUUID().slice(0, 8)}`, icon: 'book', organizationMode: 'book_per_folder' };
    return (await call<{ id: number }>('POST', '/libraries', library, 201)).id;
  }

  async function addBook(libraryId: number, title: string, author: string): Promise<number> {
    return (await call<{ bookId: number }>('POST', '/books/metadata-only', { libraryId, title, authors: [author] }, 201)).bookId;
  }

  async function putInBucket(key: string, content?: string, title = key): Promise<void> {
    const path = content
      ? join(cloudRoot, 'work', randomUUID())
      : await createEpubFixture(join(cloudRoot, 'work'), `${randomUUID()}.epub`, { title, uid: key });
    if (content) await writeFile(path, content);
    await storage.putFile(key, path, 'application/epub+zip');
  }

  function files(bookId: number) {
    return ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, bookId));
  }

  async function storedKeys(prefix: string): Promise<string[]> {
    return (await storage.list(prefix)).objects.map((object) => object.key);
  }

  it('says what this server can do, and only to people who manage libraries', async () => {
    expect(await call('GET', '/book-sources')).toEqual({
      bucketEnabled: true,
      serverEnabled: true,
      ircEnabled: true,
      mamEnabled: false,
      scurryUrl: 'http://nas.local:3000/scurry',
    });
    const reader = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    for (const url of ['/book-sources', '/book-sources/bucket/folder', '/book-sources/bucket/search?q=dune']) {
      const response = await ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: authHeader(reader.accessToken) });
      expect(response.statusCode).toBe(403);
    }
  });

  it('browses the bucket without its own folder, and refuses a file that is not a foreign book', async () => {
    const library = await createLibrary();
    const bookId = await addBook(library, 'Browsed', 'Some Author');
    await putInBucket(`${old}browse/Some Author - Browsed.epub`);
    await putInBucket(`${old}browse/deeper/Other.epub`);
    await putInBucket(`${old}browse/cover.jpg`, 'x');

    const top = await call<BucketFolderPage>('GET', '/book-sources/bucket/folder');
    expect(top.folders).toContain(old.slice(0, -1));
    const own = await call<BucketFolderPage>('GET', `/book-sources/bucket/folder?prefix=${encodeURIComponent(`${base.split('/')[0]}/`)}`);
    expect(own.folders).toEqual([]);
    const folder = await call<BucketFolderPage>('GET', `/book-sources/bucket/folder?prefix=${encodeURIComponent(`${old}browse/`)}`);
    expect(folder.folders).toEqual(['deeper']);
    expect(folder.files.map((file) => file.name)).toEqual(['Some Author - Browsed.epub']);

    for (const key of [`${base}/libraries/x/y.epub`, `${old}browse/cover.jpg`]) {
      await call('POST', `/book-sources/books/${bookId}/bucket-file`, { key }, 400);
    }
    await call('GET', '/book-sources/bucket/folder?prefix=no-slash', undefined, 400);
  });

  it('copies a chosen file into the folder of the book and leaves the original', async () => {
    const library = await createLibrary();
    const bookId = await addBook(library, 'The Left Hand of Darkness', 'Ursula K. Le Guin');
    const key = `${old}pick/Ursula K. Le Guin - The Left Hand of Darkness.epub`;
    await putInBucket(key);

    const [suggested] = await call<BucketFileSuggestion[]>('GET', `/book-sources/books/${bookId}/suggestions`);
    expect(suggested).toMatchObject({ key, score: 100 });
    expect((await call<BucketFile[]>('GET', '/book-sources/bucket/search?q=guin%20dark')).map((file) => file.key)).toEqual([key]);

    const copy = await call<BucketCopyStatus>('POST', `/book-sources/books/${bookId}/bucket-file`, { key }, 202);
    expect(copy).toEqual({ state: 'waiting', error: null });
    await vi.waitFor(async () => expect(await files(bookId)).toHaveLength(1), WAIT);
    const { path } = await call<CloudBookFolder>('GET', `/cloud-storage/books/${bookId}/folder`);
    await vi.waitFor(async () => expect(await storedKeys(path!)).toHaveLength(1), WAIT);
    expect(await storage.head(key)).not.toBeNull();

    await call('POST', `/book-sources/books/${bookId}/bucket-file`, { key }, 202);
    await vi.waitFor(async () => {
      const status = await call<BucketCopyStatus>('GET', `/book-sources/books/${bookId}/bucket-file`);
      expect(status).toEqual({ state: 'error', error: 'This file is already attached to this book' });
    }, WAIT);
  });

  it('copies a file from the book server into the folder of the book and leaves the original', async () => {
    const library = await createLibrary();
    const bookId = await addBook(library, 'Babel', 'R. F. Kuang');
    const folder = 'R. F. Kuang - Babel (Ünï & #1 50%+)';
    const key = `${folder}/R. F. Kuang - Babel.epub`;
    const path = join(cloudRoot, 'server', 'books', folder);
    await mkdir(path);
    const epub = await createEpubFixture(path, 'R. F. Kuang - Babel.epub', { title: 'Babel', uid: 'server' });
    const original = await readFile(epub);
    await writeFile(join(path, 'Unfinished.epub.!qB'), 'x');

    expect(await call<BucketFolderPage>('GET', '/book-sources/bucket/folder?store=server')).toMatchObject({ folders: [folder], files: [] });
    const inside = await call<BucketFolderPage>(
      'GET',
      `/book-sources/bucket/folder?${new URLSearchParams({ prefix: `${folder}/`, store: 'server' })}`,
    );
    expect(inside.files.map((file) => file.key)).toEqual([key]);
    expect((await call<BucketFile[]>('GET', '/book-sources/bucket/search?q=kuang&store=server')).map((file) => file.key)).toEqual([key]);
    expect((await call<BucketFileSuggestion[]>('GET', `/book-sources/books/${bookId}/suggestions?store=server`))[0]).toMatchObject({
      key,
      score: 100,
    });
    await call('GET', '/book-sources/bucket/folder?store=elsewhere', undefined, 400);

    await call('POST', `/book-sources/books/${bookId}/bucket-file`, { key, store: 'server' }, 202);
    await vi.waitFor(async () => {
      expect(await call('GET', `/book-sources/books/${bookId}/bucket-file`)).toEqual({ state: 'done', error: null });
    }, WAIT);
    const { path: bookFolder } = await call<CloudBookFolder>('GET', `/cloud-storage/books/${bookId}/folder`);
    await vi.waitFor(async () => expect(await storedKeys(bookFolder!)).toHaveLength(1), WAIT);
    const [stored] = await storedKeys(bookFolder!);
    await storage.downloadToFile(stored, join(cloudRoot, 'work', 'stored.epub'));
    expect((await readFile(join(cloudRoot, 'work', 'stored.epub'))).equals(original)).toBe(true);
    expect((await readFile(epub)).equals(original)).toBe(true);
  });

  it('matches a whole library, leaving doubtful books for a person', async () => {
    const library = await createLibrary();
    const clear = await addBook(library, 'Piranesi', 'Susanna Clarke');
    const doubtful = await addBook(library, 'Annihilation', 'Jeff VanderMeer');
    const none = await addBook(library, 'Not In The Bucket', 'Nobody Atall');
    const neighbour = await addBook(library, 'Kindred', 'Octavia Butler');
    await putInBucket(`${old}match/Susanna Clarke - Piranesi.epub`, undefined, 'Piranesi');
    await putInBucket(`${old}match/Octavia Butler - Kindred Spirits.epub`, undefined, 'Kindred Spirits');
    await putInBucket(`${old}match/Jeff VanderMeer - Annihilation.epub`);
    await putInBucket(`${old}elsewhere/Annihilation - Jeff VanderMeer.epub`, 'another edition');

    expect(await call('POST', `/book-sources/libraries/${library}/match`, undefined, 202)).toMatchObject({ running: true, checking: true });
    await vi.waitFor(async () => {
      const status = await call<BucketMatchRun>('GET', `/book-sources/libraries/${library}/match`);
      expect(status).toEqual({ running: false, checking: false, total: 1, processed: 1, failed: 0, error: null });
    }, WAIT);
    expect(await files(clear)).toHaveLength(1);

    const page = await call<BooksWithoutFilePage>('GET', `/book-sources/libraries/${library}/books`);
    expect(page.items.map((book) => book.bookId)).toEqual([doubtful, neighbour, none]);
    expect(page.items[0].suggestions).toHaveLength(2);
    expect(page.items[2].suggestions).toEqual([]);
    const found = await call<BooksWithoutFilePage>('GET', `/book-sources/libraries/${library}/books?q=vander&size=1`);
    expect(found).toMatchObject({ total: 1, size: 1, items: [{ title: 'Annihilation', authors: ['Jeff VanderMeer'] }] });
  });

  it('adds new files at night, but not a neighbour, and not one that was removed', async () => {
    const library = await createLibrary();
    const url = `/book-sources/libraries/${library}/auto-match`;
    const solaris = await addBook(library, 'Solaris', 'Stanislaw Lem');
    const fiasco = await addBook(library, 'Fiasco', 'Stanislaw Lem');
    const nights = ctx.app.get(AutoMatchService, { strict: false });
    const nextNight = async () => {
      const yesterday = new Date(Date.now() - 24 * 60 * 60_000);
      await ctx.db.update(bucketAutoMatchLibraries).set({ checkedAt: yesterday }).where(eq(bucketAutoMatchLibraries.libraryId, library));
      await nights.runDue();
    };
    expect(await call('GET', url)).toEqual({ enabled: false, checkedAt: null, error: null, recent: [] });
    expect(await call<AutoMatchState>('PUT', url, { enabled: true })).toMatchObject({ enabled: true, checkedAt: null });
    await nights.runDue();
    expect(await call<AutoMatchState>('GET', url)).toMatchObject({ checkedAt: null });

    await putInBucket(`${old}night/Stanislaw Lem - Solaris.epub`, undefined, 'Solaris');
    await putInBucket(`${old}night/Stanislaw Lem - Fiasco Returns.epub`, undefined, 'Fiasco Returns');
    await nextNight();
    const [added] = await files(solaris);
    expect(added).toBeDefined();
    expect(await files(fiasco)).toEqual([]);
    const state = await call<AutoMatchState>('GET', url);
    expect(state.checkedAt).not.toBeNull();
    expect(state.recent).toMatchObject([{ bookId: solaris, title: 'Solaris', fileName: 'Stanislaw Lem - Solaris.epub', error: null }]);

    await ctx.db.delete(schema.bookFiles).where(eq(schema.bookFiles.id, added.id));
    await nextNight();
    expect(await files(solaris)).toEqual([]);
    expect((await call<AutoMatchState>('GET', url)).recent).toEqual([]);

    await putInBucket(`${old}night/Stanislaw Lem - Fiasco.epub`, undefined, 'Fiasco');
    await call('PUT', url, { enabled: false });
    await nights.runDue(new Date(Date.now() + 48 * 60 * 60_000));
    expect(await files(fiasco)).toEqual([]);
    await call('PUT', url, { enabled: 'yes' }, 400);
  });

  it('finds a book on IRC and adds the pick to it', async () => {
    const library = await createLibrary();
    const bookId = await addBook(library, 'Mistborn', 'Brandon Sanderson');
    const other = await addBook(library, 'Another Book', 'Brandon Sanderson');
    const finished = async (jobId: string) => {
      let job!: IrcJobView;
      await vi.waitFor(async () => {
        job = await call<IrcJobView>('GET', `/book-sources/books/${bookId}/irc-jobs/${jobId}`);
        expect(['done', 'error']).toContain(job.state);
      }, WAIT);
      expect(job.state, job.status).toBe('done');
      return job;
    };

    const search = await finished((await call<IrcJobView>('POST', `/book-sources/books/${bookId}/irc-search`, {}, 202)).id);
    expect(search.query).toBe('Brandon Sanderson Mistborn');
    const pick = search.results!.find((result) => result.ext === 'epub')!;
    await call('GET', `/book-sources/books/${other}/irc-jobs/${search.id}`, undefined, 404);

    const started = await call<IrcJobView>('POST', `/book-sources/books/${bookId}/irc-download`, { searchJobId: search.id, index: pick.index }, 202);
    await finished(started.id);
    expect(await files(bookId)).toHaveLength(1);
    const { path } = await call<CloudBookFolder>('GET', `/cloud-storage/books/${bookId}/folder`);
    expect(await storedKeys(path!)).toHaveLength(1);
  });
});
