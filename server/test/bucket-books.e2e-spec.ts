const cloudRoot = vi.hoisted(() => {
  const { mkdtempSync } = process.getBuiltinModule('node:fs');
  const { tmpdir } = process.getBuiltinModule('node:os');
  const { join } = process.getBuiltinModule('node:path');
  const requireFromHere = process.getBuiltinModule('node:module').createRequire(__filename);
  const root = mkdtempSync(join(tmpdir(), 'bucket-books-e2e-'));
  process.env.FFPROBE_PATH ??= (requireFromHere('@ffprobe-installer/ffprobe') as { path: string }).path;
  // E2E_STORAGE_DRIVER=s3 runs the same scenarios against an S3 server named by the usual S3 variables.
  process.env.STORAGE_DRIVER = process.env.E2E_STORAGE_DRIVER ?? 'filesystem';
  process.env.STORAGE_FILESYSTEM_ROOT = join(root, 'bucket');
  process.env.S3_BASE_FOLDER = `/bucket-books-${Date.now()}/data`;
  process.env.LIBRARY_BROWSE_ROOT = join(root, 'libraries');
  process.env.TMP_DIR = join(root, 'tmp');
  return root;
});

import { randomUUID } from 'crypto';
import { mkdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { eq } from 'drizzle-orm';
import { vi } from 'vitest';

import {
  Permission,
  type BucketBook,
  type BucketBookPage,
  type BucketBooksStatus,
  type BucketCreateStatus,
  type CloudBookFolder,
} from '@bookorbit/types';
import * as cloudSchema from '../src/db/cloud-schema';
import * as schema from '../src/db/schema';
import { BucketFilesService } from '../src/modules/cloud-storage/bucket-files.service';
import { STORAGE_PROVIDER, type StorageProvider } from '../src/modules/cloud-storage/providers/storage-provider';
import { createPdfFixture, createZipArchiveFixture } from './e2e/metadata-write/metadata-write-fixture-builder';
import {
  authHeader,
  closeReaderStateIsolationE2EContext,
  createReaderStateIsolationE2EContext,
  createUserAndLogin,
  type ReaderStateIsolationE2EContext,
} from './e2e/reader-state-isolation/reader-state-isolation-harness';

const SCENARIO_TIMEOUT_MS = 120_000;
const WAIT = { timeout: 30_000, interval: 100 };
const OPTIONS = { allFormats: false, findDetails: false };

interface Inside {
  title: string;
  author?: string;
  series?: [string, string];
  description?: string;
}

describe('books from bucket files (e2e)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  const work = join(cloudRoot, 'work');
  let ctx!: ReaderStateIsolationE2EContext;
  let storage!: StorageProvider;

  beforeAll(async () => {
    await mkdir(join(cloudRoot, 'libraries'), { recursive: true });
    await mkdir(work, { recursive: true });
    ctx = await createReaderStateIsolationE2EContext({ realMetadata: true, multipart: true });
    storage = ctx.app.get<StorageProvider>(STORAGE_PROVIDER, { strict: false });
    await ctx.db.delete(cloudSchema.bucketFiles);
    await ctx.db.delete(cloudSchema.bucketFileBooks);
  }, SCENARIO_TIMEOUT_MS);

  afterAll(async () => {
    if (ctx) await closeReaderStateIsolationE2EContext(ctx);
    await rm(cloudRoot, { recursive: true, force: true });
  });

  async function call<T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: Record<string, unknown>, status = 200): Promise<T> {
    const response = await ctx.app.inject({ method, url: `/api/v1${url}`, headers: authHeader(ctx.adminToken), payload });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body ? response.json() : undefined) as T;
  }

  async function createLibrary(): Promise<number> {
    const library = { name: `Library ${randomUUID().slice(0, 8)}`, icon: 'book', organizationMode: 'book_per_folder' };
    return (await call<{ id: number }>('POST', '/libraries', library, 201)).id;
  }

  async function putEpub(key: string, { title, author, series, description }: Inside): Promise<void> {
    const opf = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:identifier id="id">${randomUUID()}</dc:identifier><dc:title>${title}</dc:title><dc:language>en</dc:language>
      ${author ? `<dc:creator>${author}</dc:creator>` : ''}${description ? `<dc:description>${description}</dc:description>` : ''}
      ${series ? `<meta name="calibre:series" content="${series[0]}"/><meta name="calibre:series_index" content="${series[1]}"/>` : ''}
      </metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>`;
    const path = await createZipArchiveFixture(work, `${randomUUID()}.epub`, [
      { path: 'mimetype', content: 'application/epub+zip', store: true },
      {
        path: 'META-INF/container.xml',
        content:
          '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      },
      { path: 'book.opf', content: opf },
      { path: 'c.xhtml', content: `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>${title}</p></body></html>` },
    ]);
    await storage.putFile(key, path, 'application/epub+zip');
  }

  async function putPdf(key: string): Promise<void> {
    await storage.putFile(key, await createPdfFixture(work, `${randomUUID()}.pdf`), 'application/pdf');
  }

  async function scan(library: number): Promise<BucketBooksStatus['scan']> {
    await call('POST', '/book-sources/bucket/scan', undefined, 202);
    let status!: BucketBooksStatus;
    await vi.waitFor(async () => {
      status = await call<BucketBooksStatus>('GET', `/book-sources/libraries/${library}/new-books/status`);
      expect(status.scan.running).toBe(false);
    }, WAIT);
    expect(status.scan.error).toBeNull();
    return status.scan;
  }

  const list = (library: number, query = '') => call<BucketBookPage>('GET', `/book-sources/libraries/${library}/new-books?size=100${query}`);

  async function find(library: number, title: string): Promise<BucketBook> {
    const book = (await list(library, '&show=all')).items.find((item) => item.title === title);
    expect(book, title).toBeDefined();
    return book!;
  }

  async function finished(library: number): Promise<BucketCreateStatus> {
    let status!: BucketBooksStatus;
    await vi.waitFor(async () => {
      status = await call<BucketBooksStatus>('GET', `/book-sources/libraries/${library}/new-books/status`);
      expect(status.create.running).toBe(false);
    }, WAIT);
    return status.create;
  }

  async function booksOf(library: number) {
    return ctx.db
      .select({
        id: schema.books.id,
        title: schema.bookMetadata.title,
        description: schema.bookMetadata.description,
        series: schema.bookMetadata.seriesName,
        number: schema.bookMetadata.seriesIndex,
      })
      .from(schema.books)
      .innerJoin(schema.bookMetadata, eq(schema.bookMetadata.bookId, schema.books.id))
      .where(eq(schema.books.libraryId, library))
      .orderBy(schema.bookMetadata.title);
  }

  async function filesOf(bookId: number) {
    const rows = await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, bookId));
    return rows.map((row) => row.format).sort();
  }

  it('suggests books, makes the clear ones at once and the others as a person decides', async () => {
    const library = await createLibrary();
    const old = 'old/';
    await putEpub(`${old}Frank Herbert - Dune.epub`, {
      title: 'Dune',
      author: 'Frank Herbert',
      series: ['Dune Chronicles', '1'],
      description: 'Sand.',
    });
    await putEpub(`${old}Frank Herbert - Dune Messiah.epub`, { title: 'Dune Messiah', author: 'Frank Herbert' });
    await putPdf(`${old}Dune - Frank Herbert.pdf`);
    await putEpub(`${old}Susanna Clarke - Piranesi.epub`, { title: 'Piranesi', author: 'Susanna Clarke' });
    await putEpub(`${old}Jane Austen - Emma.epub`, { title: 'Scan 0001', author: 'Unknown' });
    await putEpub(`${old}Martha Wells - Network Effect.epub`, { title: 'Network Effect', author: 'Martha Wells' });
    await writeFile(join(work, 'broken'), 'not a zip');
    await storage.putFile(`${old}Broken Writer - Broken Book.epub`, join(work, 'broken'), 'application/epub+zip');
    const waiting = await call<{ bookId: number }>(
      'POST',
      '/books/metadata-only',
      { libraryId: library, title: 'Piranesi', authors: ['Susanna Clarke'] },
      201,
    );

    expect(await scan(library)).toMatchObject({ total: 6, processed: 6, failed: 0, truncated: false });
    expect(await scan(library)).toMatchObject({ total: 0, processed: 0 });

    const all = await list(library);
    expect(all).toMatchObject({ total: 6, counts: { clear: 4, check: 2, hidden: 0 } });
    expect(await find(library, 'Dune')).toMatchObject({ clear: true, state: 'new', seriesName: 'Dune Chronicles', seriesIndex: '1' });
    expect((await find(library, 'Dune')).files.map((file) => file.name)).toEqual(['Frank Herbert - Dune.epub', 'Dune - Frank Herbert.pdf']);
    expect(await find(library, 'Piranesi')).toMatchObject({ state: 'withoutFile', matches: [{ bookId: waiting.bookId }] });
    expect((await list(library, '&show=check')).items.map((book) => book.title)).toEqual(['Broken Book', 'Scan 0001']);
    expect((await list(library, '&q=messiah')).items.map((book) => book.title)).toEqual(['Dune Messiah']);

    await call('POST', `/book-sources/libraries/${library}/new-books/clear`, { ...OPTIONS, allFormats: true }, 202);
    expect(await finished(library)).toEqual({
      running: false,
      total: 4,
      processed: 4,
      created: 3,
      attached: 1,
      present: 0,
      unsure: 0,
      failed: 0,
    });
    const made = await booksOf(library);
    expect(made.map((book) => book.title)).toEqual(['Dune', 'Dune Messiah', 'Network Effect', 'Piranesi']);
    expect(made[0]).toMatchObject({ series: 'Dune Chronicles', number: '1', description: 'Sand.' });
    expect(await filesOf(made[0].id)).toEqual(['epub', 'pdf']);
    expect(await filesOf(waiting.bookId)).toEqual(['epub']);
    const { path } = await call<CloudBookFolder>('GET', `/cloud-storage/books/${made[0].id}/folder`);
    expect(path).toContain('Dune - Frank Herbert [');
    await vi.waitFor(async () => expect((await storage.list(path!)).objects).toHaveLength(2), WAIT);
    expect(await storage.head(`${old}Frank Herbert - Dune.epub`)).not.toBeNull();

    const wrong = await find(library, 'Scan 0001');
    const edit = { title: 'Emma', authors: ['Jane Austen'], seriesName: null, seriesIndex: null };
    const { workId } = await call<{ workId: string }>('PATCH', `/book-sources/bucket/works/${wrong.workId}`, edit);
    await scan(library);
    expect(await find(library, 'Emma')).toMatchObject({ workId, clear: true });
    const broken = await find(library, 'Broken Book');
    await call('POST', `/book-sources/libraries/${library}/new-books`, { ...OPTIONS, items: [{ workId }, { workId: broken.workId }] }, 202);
    expect(await finished(library)).toMatchObject({ total: 2, created: 1, failed: 1 });
    expect((await booksOf(library)).map((book) => book.title)).toEqual(['Dune', 'Dune Messiah', 'Emma', 'Network Effect', 'Piranesi']);
    expect((await find(library, 'Broken Book')).error).toBeTruthy();

    await call('POST', '/book-sources/bucket/works/hide', { workIds: [broken.workId], hidden: true }, 204);
    expect(await list(library)).toMatchObject({ total: 0, counts: { clear: 0, check: 0, hidden: 1 } });

    const second = await createLibrary();
    expect((await list(second)).counts).toEqual({ clear: 5, check: 0, hidden: 1 });
  });

  it('leaves a doubtful book to a person, and suggests the file of a deleted book again', async () => {
    const library = await createLibrary();
    await call('POST', '/books/metadata-only', { libraryId: library, title: 'Storm Front', authors: ['Jim Butcher'] }, 201);
    await putEpub('doubt/Jim Butcher - Storm Front A Novel.epub', { title: 'Storm Front: A Novel', author: 'Jim Butcher' });
    await scan(library);
    const book = await find(library, 'Storm Front: A Novel');
    expect(book.state).toBe('similar');

    const create = async (choice: Record<string, unknown>) => {
      await call('POST', `/book-sources/libraries/${library}/new-books`, { ...OPTIONS, items: [{ workId: book.workId, ...choice }] }, 202);
      return finished(library);
    };
    expect(await create({})).toMatchObject({ unsure: 1, created: 0 });
    expect(await create({ separate: true })).toMatchObject({ created: 1 });
    const made = (await booksOf(library)).find((row) => row.title === 'Storm Front: A Novel')!;
    expect((await list(library, '&q=storm')).total).toBe(0);

    const removed = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/books',
      headers: authHeader(ctx.adminToken),
      payload: { bookIds: [made.id] },
    });
    expect(removed.statusCode, removed.body).toBe(204);
    expect((await list(library, '&q=storm')).total).toBe(1);
    expect(await create({ bookId: book.matches[0].bookId })).toMatchObject({ attached: 1 });
    expect(await filesOf(book.matches[0].bookId)).toEqual(['epub']);
  });

  it('keeps a file the store would not give for the next run, and drops files that are gone', async () => {
    const library = await createLibrary();
    await putEpub('later/Ann Leckie - Ancillary Justice.epub', { title: 'Ancillary Justice', author: 'Ann Leckie' });
    const failing = vi.spyOn(ctx.app.get(BucketFilesService, { strict: false }), 'readRange').mockRejectedValue(new Error('AccessDenied'));
    expect(await scan(library)).toMatchObject({ total: 1, failed: 1 });
    expect(await find(library, 'Ancillary Justice')).toMatchObject({ pending: true, clear: false });
    failing.mockRestore();
    expect(await scan(library)).toMatchObject({ total: 1, failed: 0 });
    expect(await find(library, 'Ancillary Justice')).toMatchObject({ pending: false, clear: true });

    await storage.delete(['later/Ann Leckie - Ancillary Justice.epub']);
    await scan(library);
    expect((await list(library, '&q=ancillary')).total).toBe(0);
  });

  it('is only for people who manage libraries and may upload', async () => {
    const library = await createLibrary();
    const reader = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    const manager = await createUserAndLogin(ctx, { permissions: [Permission.ManageLibraries] });
    const status = async (token: string, method: 'GET' | 'POST', url: string, payload?: Record<string, unknown>) =>
      (await ctx.app.inject({ method, url: `/api/v1/book-sources/${url}`, headers: authHeader(token), payload })).statusCode;
    expect(await status(reader.accessToken, 'GET', `libraries/${library}/new-books`)).toBe(403);
    expect(await status(reader.accessToken, 'POST', 'bucket/scan')).toBe(403);
    expect([403, 404]).toContain(await status(manager.accessToken, 'POST', `libraries/${library}/new-books/clear`, OPTIONS));
    expect([403, 404]).toContain(await status(manager.accessToken, 'GET', `libraries/${library}/new-books`));
  });
});
