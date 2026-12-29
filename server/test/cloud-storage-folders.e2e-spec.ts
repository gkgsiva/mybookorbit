const cloudRoot = vi.hoisted(() => {
  const { mkdtempSync } = process.getBuiltinModule('node:fs');
  const { tmpdir } = process.getBuiltinModule('node:os');
  const { join } = process.getBuiltinModule('node:path');
  const requireFromHere = process.getBuiltinModule('node:module').createRequire(__filename);
  const root = mkdtempSync(join(tmpdir(), 'cloud-folders-e2e-'));
  process.env.FFPROBE_PATH ??= (requireFromHere('@ffprobe-installer/ffprobe') as { path: string }).path;
  // E2E_STORAGE_DRIVER=s3 runs the same scenarios against an S3 server named by the usual S3 variables.
  process.env.STORAGE_DRIVER = process.env.E2E_STORAGE_DRIVER ?? 'filesystem';
  process.env.STORAGE_FILESYSTEM_ROOT = join(root, 'bucket');
  process.env.S3_BASE_FOLDER = `/e2e-${Date.now()}/data`;
  process.env.LIBRARY_BROWSE_ROOT = join(root, 'libraries');
  process.env.TMP_DIR = join(root, 'tmp');
  return root;
});

import { randomUUID } from 'crypto';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { vi } from 'vitest';

import type { BookMergeJob, BookMergePreviewResponse, CloudBookFolder } from '@bookorbit/types';
import * as schema from '../src/db/schema';
import { bookFileObjects, bookStorageFolders } from '../src/db/cloud-schema';
import { AppDataMirrorService } from '../src/modules/cloud-storage/app-data-mirror.service';
import { BookFileSyncService } from '../src/modules/cloud-storage/book-file-sync.service';
import { CloudSyncService } from '../src/modules/cloud-storage/cloud-sync.service';
import { LocalCacheService } from '../src/modules/cloud-storage/local-cache.service';
import { STORAGE_PROVIDER, type StorageProvider } from '../src/modules/cloud-storage/providers/storage-provider';
import {
  authHeader,
  closeReaderStateIsolationE2EContext,
  createReaderStateIsolationE2EContext,
  triggerAndWaitForLibraryScan,
  type ReaderStateIsolationE2EContext,
} from './e2e/reader-state-isolation/reader-state-isolation-harness';
import { createEpubFixture, createPdfFixture } from './e2e/metadata-write/metadata-write-fixture-builder';

const SCENARIO_TIMEOUT_MS = 120_000;

describe('cloud storage folders (e2e)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let ctx!: ReaderStateIsolationE2EContext;
  let storage!: StorageProvider;
  let sync!: BookFileSyncService;
  let base!: string;

  beforeAll(async () => {
    await mkdir(join(cloudRoot, 'libraries'), { recursive: true });
    ctx = await createReaderStateIsolationE2EContext({ realMetadata: true, multipart: true });
    storage = ctx.app.get<StorageProvider>(STORAGE_PROVIDER, { strict: false });
    sync = ctx.app.get(BookFileSyncService, { strict: false });
    base = `${process.env.S3_BASE_FOLDER!.slice(1)}/`;
  }, SCENARIO_TIMEOUT_MS);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (ctx) await closeReaderStateIsolationE2EContext(ctx);
    await rm(cloudRoot, { recursive: true, force: true });
  });

  function request(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: Record<string, unknown>) {
    return ctx.app.inject({ method, url: `/api/v1${url}`, headers: authHeader(ctx.adminToken), payload });
  }

  async function createLibrary(name = `Library ${randomUUID().slice(0, 8)}`) {
    const response = await request('POST', '/libraries', { name, icon: 'book', organizationMode: 'book_per_folder' });
    expect(response.statusCode, response.body).toBe(201);
    const { id } = response.json<{ id: number }>();
    return { id, name, folder: `${base}libraries/${name}/` };
  }

  async function addMetadataBook(libraryId: number, title: string, authors = ['Frank Herbert']) {
    const response = await request('POST', '/books/metadata-only', { libraryId, title, authors });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ bookId: number }>().bookId;
  }

  async function bookFolder(bookId: number): Promise<string> {
    const response = await request('GET', `/cloud-storage/books/${bookId}/folder`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<CloudBookFolder>().path!;
  }

  function attach(bookId: number, filename: string, bytes: Buffer) {
    return postFile(`/books/${bookId}/files`, filename, bytes);
  }

  function postFile(url: string, filename: string, bytes: Buffer, contentType = 'application/octet-stream') {
    const boundary = `bookorbit-${randomUUID()}`;
    return ctx.app.inject({
      method: 'POST',
      url: `/api/v1${url}`,
      headers: { ...authHeader(ctx.adminToken), 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  }

  async function uploadToLibrary(libraryId: number, filename: string, bytes: Buffer) {
    const created = await request('POST', '/uploads', {
      filename,
      sizeBytes: bytes.length,
      idempotencyKey: randomUUID(),
      target: { kind: 'library', libraryId },
      contentType: 'application/epub+zip',
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json<{ id: string }>();
    const boundary = `bookorbit-${randomUUID()}`;
    const chunk = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${id}/chunks`,
      headers: { ...authHeader(ctx.adminToken), 'content-type': `multipart/form-data; boundary=${boundary}`, 'upload-offset': '0' },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="chunk"; filename="${filename}"\r\nContent-Type: application/epub+zip\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    expect(chunk.statusCode, chunk.body).toBe(201);
    return request('POST', `/uploads/${id}/complete`);
  }

  async function epub(title: string): Promise<Buffer> {
    return readFile(await createEpubFixture(ctx.fixture.booksPath, `${randomUUID()}.epub`, { title, uid: title }));
  }

  async function pdf(title: string): Promise<Buffer> {
    return readFile(await createPdfFixture(ctx.fixture.booksPath, `${randomUUID()}.pdf`, title));
  }

  /** Every file in the bucket under a folder, without S3's markers for the folders themselves. */
  async function storedKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | null = null;
    do {
      const page = await storage.list(prefix, token);
      keys.push(...page.objects.map((object) => object.key).filter((key) => !key.endsWith('/')));
      token = page.nextToken;
    } while (token);
    return keys.sort();
  }

  async function fileRows(bookId: number) {
    return ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, bookId));
  }

  async function putInBucket(key: string, bytes: Buffer) {
    const path = join(cloudRoot, 'outside', randomUUID());
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    await storage.putFile(key, path);
  }

  it('gives a library and a book with only metadata their folders, and stores every file of the book in it', async () => {
    const library = await createLibrary();
    expect(await storage.head(library.folder)).not.toBeNull();

    const bookId = await addMetadataBook(library.id, 'Dune: Part/One');
    const folder = await bookFolder(bookId);
    expect(folder).toBe(`${library.folder}Dune_ Part_One - Frank Herbert [${bookId}]/`);
    expect(await storage.head(folder)).not.toBeNull();

    expect((await attach(bookId, 'Dune.epub', await epub('Dune'))).statusCode).toBe(201);
    expect((await attach(bookId, 'Dune.pdf', await pdf('Dune pdf'))).statusCode).toBe(201);

    const keys = await storedKeys(library.folder);
    expect(keys).toHaveLength(2);
    expect(keys.every((key) => key.startsWith(folder))).toBe(true);
    expect(await fileRows(bookId)).toHaveLength(2);
    expect(await bookFolder(bookId)).toBe(folder);
  });

  it('keeps the folder name when the library or the book is renamed', async () => {
    const library = await createLibrary();
    const bookId = await addMetadataBook(library.id, 'Working Title');
    const folder = await bookFolder(bookId);

    expect((await request('PATCH', `/libraries/${library.id}`, { name: `${library.name} renamed` })).statusCode).toBe(200);
    await ctx.db.update(schema.bookMetadata).set({ title: 'Final Title' }).where(eq(schema.bookMetadata.bookId, bookId));
    expect((await attach(bookId, 'final.epub', await epub('Final Title'))).statusCode).toBe(201);
    await ctx.app.get(CloudSyncService, { strict: false }).runPass();

    expect(await bookFolder(bookId)).toBe(folder);
    const keys = await storedKeys(library.folder);
    expect(keys).toHaveLength(1);
    expect(keys[0].startsWith(folder)).toBe(true);
  });

  it('stores a new upload in a folder named after the file metadata', async () => {
    const library = await createLibrary();
    const response = await uploadToLibrary(library.id, 'upload.epub', await epub('Hyperion'));
    expect(response.statusCode, response.body).toBeLessThan(300);
    const [book] = await ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, library.id));

    const folder = await bookFolder(book.id);
    expect(folder).toContain(`${library.folder}Hyperion`);
    expect(folder.endsWith(` [${book.id}]/`)).toBe(true);
    const keys = await storedKeys(library.folder);
    expect(keys).toHaveLength(1);
    expect(keys[0].startsWith(folder)).toBe(true);
  });

  it('refuses an upload that storage did not take, and leaves nothing behind', async () => {
    const library = await createLibrary();
    const bookId = await addMetadataBook(library.id, 'Refused');
    vi.spyOn(storage, 'putFile').mockRejectedValue(new Error('storage down'));

    expect((await attach(bookId, 'refused.epub', await epub('Refused'))).statusCode).toBeGreaterThanOrEqual(400);
    expect(await fileRows(bookId)).toEqual([]);
    expect((await uploadToLibrary(library.id, 'new.epub', await epub(`New ${randomUUID()}`))).statusCode).toBeGreaterThanOrEqual(400);
    expect(await ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, library.id))).toHaveLength(1);

    vi.restoreAllMocks();
    expect((await attach(bookId, 'refused.epub', await epub('Refused'))).statusCode).toBe(201);
    expect(await storedKeys(library.folder)).toHaveLength(1);
  });

  it('serves a file whose local copy is gone', async () => {
    const library = await createLibrary();
    const bookId = await addMetadataBook(library.id, 'Cached');
    const bytes = await epub('Cached');
    expect((await attach(bookId, 'cached.epub', bytes)).statusCode).toBe(201);
    const [file] = await fileRows(bookId);
    await rm(file.absolutePath);

    await sync.ensureLocal(file.id);
    expect((await readFile(file.absolutePath)).equals(bytes)).toBe(true);
  });

  it('fetches only the thumbnail of a cover that is not on this server', async () => {
    const library = await createLibrary();
    const bookId = await addMetadataBook(library.id, 'Covered');
    expect((await attach(bookId, 'covered.epub', await epub('Covered'))).statusCode).toBe(201);
    const cover = await sharp({ create: { width: 1200, height: 1800, channels: 3, background: '#2878c8' } })
      .jpeg()
      .toBuffer();
    expect((await postFile(`/books/${bookId}/cover`, 'cover.jpg', cover, 'image/jpeg')).statusCode).toBe(204);
    const first = await request('GET', `/books/${bookId}/thumbnail`);
    expect(first.statusCode, first.body).toBe(200);

    const mirror = ctx.app.get(AppDataMirrorService, { strict: false });
    await mirror.syncPass(Date.now() + 60_000);
    const coverKeys = await storedKeys(`${base}appdata/covers/${bookId}/`);
    const thumbnailKey = coverKeys.find((key) => key.endsWith('/ebook/thumbnail.jpg'));
    expect(thumbnailKey).toBeDefined();
    expect(coverKeys.length).toBeGreaterThan(1);

    const coverDir = join(ctx.fixture.booksPath, 'covers', String(bookId));
    const cache = ctx.app.get(LocalCacheService, { strict: false });
    for (const entry of cache.list('appdata')) if (entry.path.startsWith(coverDir)) cache.forget(entry.path);
    mirror.invalidate(join(coverDir, 'ebook', 'thumbnail.jpg'));
    await rm(coverDir, { recursive: true });
    const list = vi.spyOn(storage, 'list');
    const download = vi.spyOn(storage, 'downloadToFile');

    const again = await request('GET', `/books/${bookId}/thumbnail`);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.rawPayload.equals(first.rawPayload)).toBe(true);
    expect(download.mock.calls.map(([key]) => key)).toEqual([thumbnailKey]);
    expect(list).not.toHaveBeenCalled();

    const full = await request('GET', `/books/${bookId}/cover`);
    expect(full.statusCode, full.body).toBe(200);
    expect(full.rawPayload.equals(cover)).toBe(true);
  });

  it('deletes the stored files of a deleted file and a deleted book', async () => {
    const library = await createLibrary();
    const bookId = await addMetadataBook(library.id, 'Deleted');
    await attach(bookId, 'one.epub', await epub('Deleted one'));
    await attach(bookId, 'two.pdf', await pdf('Deleted two'));
    const folder = await bookFolder(bookId);
    const [first] = await fileRows(bookId);

    const removed = await request('DELETE', `/books/files/${first.id}`);
    expect(removed.statusCode, removed.body).toBeLessThan(300);
    await vi.waitFor(async () => expect(await storedKeys(folder)).toHaveLength(1), 10_000);
    expect(await storage.head(folder)).not.toBeNull();

    const deleted = await request('DELETE', '/books', { bookIds: [bookId] });
    expect(deleted.statusCode, deleted.body).toBeLessThan(300);
    await vi.waitFor(async () => expect(await storage.head(folder)).toBeNull(), 10_000);
    expect(await storedKeys(library.folder)).toEqual([]);
    expect(await storage.head(library.folder)).not.toBeNull();
  });

  it('moves the folder of a book that moves to another library', async () => {
    const source = await createLibrary();
    const target = await createLibrary();
    const bookId = await addMetadataBook(source.id, 'Moving');
    await attach(bookId, 'moving.epub', await epub('Moving'));
    const oldFolder = await bookFolder(bookId);
    const [targetFolder] = await ctx.db.select().from(schema.libraryFolders).where(eq(schema.libraryFolders.libraryId, target.id));
    // An evicted local copy: the move has to fetch it first.
    const [file] = await fileRows(bookId);
    await rm(file.absolutePath);

    const moved = await request('POST', '/books/move', {
      selection: { bookIds: [bookId] },
      targetLibraryId: target.id,
      targetFolderId: targetFolder.id,
      collisionPolicy: 'skip',
    });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.body).toContain('"succeeded":1');

    const folder = await bookFolder(bookId);
    expect(folder.startsWith(target.folder)).toBe(true);
    await vi.waitFor(async () => {
      expect(await storedKeys(folder)).toHaveLength(1);
      expect(await storedKeys(source.folder)).toEqual([]);
      expect(await storage.head(oldFolder)).toBeNull();
    }, 10_000);
  });

  it('puts the files of merged books in the folder of the book that stays', async () => {
    const library = await createLibrary();
    const target = await addMetadataBook(library.id, 'Kept');
    const other = await addMetadataBook(library.id, 'Merged Away');
    await attach(target, 'kept.epub', await epub('Kept'));
    await attach(other, 'merged.pdf', await pdf('Merged'));
    const folder = await bookFolder(target);
    const otherFolder = await bookFolder(other);
    for (const bookId of [target, other]) for (const file of await fileRows(bookId)) await rm(file.absolutePath);

    const selection = { targetBookId: target, sourceBookIds: [other] };
    const preview = await request('POST', '/books/merge/preview', selection);
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json<BookMergePreviewResponse>().blockers).toEqual([]);
    const started = await request('POST', '/books/merge', { ...selection, previewToken: preview.json<BookMergePreviewResponse>().previewToken });
    expect(started.statusCode, started.body).toBe(202);
    await vi.waitFor(
      async () => {
        const job = (await request('GET', `/books/merge/jobs/${started.json<{ jobId: number }>().jobId}`)).json<BookMergeJob>();
        expect(job.status).toBe('done');
        expect(await storedKeys(folder)).toHaveLength(2);
        expect(await storage.head(otherFolder)).toBeNull();
      },
      { timeout: 30_000, interval: 200 },
    );
    expect(await storedKeys(library.folder)).toHaveLength(2);
    expect(await fileRows(target)).toHaveLength(2);
  });

  it('attaches files copied into a book folder on Scan, once, and leaves other files alone', async () => {
    const library = await createLibrary();
    const bookId = await addMetadataBook(library.id, 'Scanned');
    const folder = await bookFolder(bookId);
    await putInBucket(`${folder}copied in.epub`, await epub('Scanned'));
    await putInBucket(`${folder}notes.txt`, Buffer.from('not a book'));
    await putInBucket(`${library.folder}No Book Here/stray.epub`, await epub('Stray'));
    const before = await storedKeys(library.folder);

    await triggerAndWaitForLibraryScan(ctx, library.id);
    const rows = await fileRows(bookId);
    expect(rows).toHaveLength(1);
    const [object] = await ctx.db.select().from(bookFileObjects).where(eq(bookFileObjects.bookFileId, rows[0].id));
    expect(object.objectKey).toBe(`${folder}copied in.epub`);
    expect(await ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, library.id))).toHaveLength(1);

    await triggerAndWaitForLibraryScan(ctx, library.id);
    expect(await fileRows(bookId)).toHaveLength(1);
    expect(await storedKeys(library.folder)).toEqual(before);
  });

  it('never overwrites a file someone put in a book folder', async () => {
    const library = await createLibrary();
    const bookId = await addMetadataBook(library.id, 'Collision');
    const folder = await bookFolder(bookId);
    expect((await attach(bookId, 'same.epub', await epub('Collision'))).statusCode).toBe(201);
    const [key] = await storedKeys(folder);
    const foreign = key.replace(/\.epub$/, '.pdf');
    await putInBucket(foreign, Buffer.from('mine'));

    expect((await attach(bookId, 'same.pdf', await pdf('Collision pdf'))).statusCode).toBe(201);
    expect((await storage.head(foreign))!.size).toBe(4);
    expect(await storedKeys(folder)).toHaveLength(3);
  });

  it('keeps the files of a deleted library unless asked to delete them', async () => {
    const kept = await createLibrary();
    const dropped = await createLibrary();
    for (const library of [kept, dropped]) {
      const bookId = await addMetadataBook(library.id, 'In A Library');
      expect((await attach(bookId, 'book.epub', await epub(`In ${library.name}`))).statusCode).toBe(201);
    }
    expect((await request('DELETE', `/libraries/${kept.id}`)).statusCode).toBeLessThan(300);
    expect((await request('DELETE', `/libraries/${dropped.id}?deleteFiles=true`)).statusCode).toBeLessThan(300);
    await vi.waitFor(async () => {
      expect(await storedKeys(dropped.folder)).toEqual([]);
      expect(await storage.head(dropped.folder)).toBeNull();
    }, 10_000);
    await sync.sweepOrphans();
    expect(await storedKeys(kept.folder)).toHaveLength(1);
    expect(await ctx.db.select().from(bookStorageFolders).where(eq(bookStorageFolders.libraryId, kept.id))).toEqual([]);

    const again = await createLibrary(`${kept.name}`);
    expect((await request('GET', `/libraries/${again.id}`)).statusCode).toBe(200);
    const bookId = await addMetadataBook(again.id, 'Second Life');
    expect(await bookFolder(bookId)).toContain(`${base}libraries/${kept.name} (2)/`);
  });

  it('ignores a folder chosen by the client and keeps one folder per book', async () => {
    const name = `Own folder ${randomUUID()}`;
    const response = await request('POST', '/libraries', { name, icon: 'book', folders: ['/tmp'] });
    expect(response.statusCode, response.body).toBe(201);
    const library = response.json<{ folders: { path: string }[]; organizationMode: string }>();
    expect(library.folders.map((folder) => folder.path)).toEqual([join(cloudRoot, 'libraries', name)]);
    expect(library.organizationMode).toBe('book_per_folder');
    expect((await request('POST', '/libraries', { name: `${name} b`, icon: 'book', organizationMode: 'book_per_file' })).statusCode).toBe(400);
  });
});
