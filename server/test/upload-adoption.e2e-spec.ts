vi.hoisted(() => {
  const requireFromHere = process.getBuiltinModule('node:module').createRequire(__filename);
  process.env.FFPROBE_PATH ??= (requireFromHere('@ffprobe-installer/ffprobe') as { path: string }).path;
});

import { randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import { and, eq } from 'drizzle-orm';
import { vi } from 'vitest';

import * as schema from '../src/db/schema';
import { MetadataOnlyBookService } from '../src/modules/book/metadata-only-book.service';
import {
  authHeader,
  closeReaderStateIsolationE2EContext,
  createLibraryWithFolder,
  createReaderStateIsolationE2EContext,
  triggerAndWaitForLibraryScan,
  type ReaderStateIsolationE2EContext,
} from './e2e/reader-state-isolation/reader-state-isolation-harness';
import { createEpubFixture, createM4bFixture, createPdfFixture } from './e2e/metadata-write/metadata-write-fixture-builder';

const SCENARIO_TIMEOUT_MS = 180_000;

type InjectResponse = Awaited<ReturnType<ReaderStateIsolationE2EContext['app']['inject']>>;

function multipart(field: string, filename: string, contentType: string, bytes: Buffer) {
  const boundary = `bookorbit-${randomUUID()}`;
  return {
    boundary,
    body: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

async function attachFile(ctx: ReaderStateIsolationE2EContext, bookId: number, filename: string, contentType: string, bytes: Buffer) {
  const form = multipart('file', filename, contentType, bytes);
  return ctx.app.inject({
    method: 'POST',
    url: `/api/v1/books/${bookId}/files`,
    headers: { ...authHeader(ctx.adminToken), 'content-type': `multipart/form-data; boundary=${form.boundary}` },
    payload: form.body,
  });
}

async function uploadLibraryFile(
  ctx: ReaderStateIsolationE2EContext,
  libraryId: number,
  filename: string,
  contentType: string,
  bytes: Buffer,
  selectedBookId: number,
  expectedConfidence?: 'high' | 'possible',
): Promise<InjectResponse> {
  const created = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/uploads',
    headers: authHeader(ctx.adminToken),
    payload: {
      filename,
      sizeBytes: bytes.length,
      idempotencyKey: randomUUID(),
      target: { kind: 'library', libraryId },
      contentType,
    },
  });
  expect(created.statusCode).toBe(201);
  const sessionId = created.json<{ id: string }>().id;
  const form = multipart('chunk', filename, contentType, bytes);
  const chunk = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${sessionId}/chunks`,
    headers: {
      ...authHeader(ctx.adminToken),
      'content-type': `multipart/form-data; boundary=${form.boundary}`,
      'upload-offset': '0',
    },
    payload: form.body,
  });
  expect(chunk.statusCode).toBe(201);

  const preview = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/uploads/${sessionId}/adoption-candidates`,
    headers: authHeader(ctx.adminToken),
  });
  expect(preview.statusCode).toBe(200);
  expect(preview.json<{ candidates: Array<{ bookId: number }> }>().candidates).toEqual(
    expect.arrayContaining([expect.objectContaining({ bookId: selectedBookId, ...(expectedConfidence ? { confidence: expectedConfidence } : {}) })]),
  );
  expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, selectedBookId))).toEqual([]);
  const selected = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${sessionId}/adoption`,
    headers: authHeader(ctx.adminToken),
    payload: { bookId: selectedBookId },
  });
  expect(selected.statusCode).toBe(201);

  return ctx.app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${sessionId}/complete`,
    headers: authHeader(ctx.adminToken),
  });
}

describe('metadata-only file adoption and delivery (e2e)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let ctx!: ReaderStateIsolationE2EContext;

  beforeAll(async () => {
    ctx = await createReaderStateIsolationE2EContext({ realMetadata: true, multipart: true });
  }, 60_000);

  afterAll(async () => {
    if (ctx) await closeReaderStateIsolationE2EContext(ctx);
  });

  it('rejects an embedded-title destination owned by another book without altering either book', async () => {
    const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder', allowedFormats: [] });
    await ctx.db.update(schema.libraries).set({ fileNamingPattern: '{title}/{title}' }).where(eq(schema.libraries.id, library.libraryId));
    const createBook = async (title: string) => {
      const response = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/books/metadata-only',
        headers: authHeader(ctx.adminToken),
        payload: { libraryId: library.libraryId, title, authors: ['Fixture Author'] },
      });

      expect(response.statusCode).toBe(201);
      return response.json<{ bookId: number }>().bookId;
    };
    const owner = await createBook(`Owner ${randomUUID()}`);
    const target = await createBook(`Target ${randomUUID()}`);
    const embeddedTitle = `Shared folder ${randomUUID()}`;
    const fixture = await createEpubFixture(ctx.fixture.booksPath, `${randomUUID()}.epub`, { title: embeddedTitle });
    const original = await readFile(fixture);
    expect((await attachFile(ctx, owner, 'owner.epub', 'application/epub+zip', original)).statusCode).toBe(201);
    const ownerFiles = await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, owner));
    const targetMetadata = await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, target));
    const response = await attachFile(
      ctx,
      target,
      'target.epub',
      'application/epub+zip',
      Buffer.concat([original, Buffer.from('different edition')]),
    );
    expect(response.statusCode).toBe(409);
    expect(response.body).toContain('The target folder is already owned by another book');
    expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, owner))).toEqual(ownerFiles);
    expect(await readFile(ownerFiles[0]!.absolutePath)).toEqual(original);
    expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, target))).toEqual([]);
    expect(await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, target))).toEqual(targetMetadata);
  });

  it('offers a near-title metadata-only book for explicit adoption without merging on preview', async () => {
    const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder', allowedFormats: [] });
    const suffix = randomUUID();
    const title = `The Mountain of Stars ${suffix}`;
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/books/metadata-only',
      headers: authHeader(ctx.adminToken),
      payload: { libraryId: library.libraryId, title, authors: ['Fixture Author'], description: 'Preserve this metadata' },
    });

    expect(created.statusCode).toBe(201);
    const bookId = created.json<{ bookId: number }>().bookId;
    const fixture = await createEpubFixture(ctx.fixture.booksPath, `${randomUUID()}.epub`, { title: `The Mountain of Star ${suffix}` });
    const adopted = await uploadLibraryFile(
      ctx,
      library.libraryId,
      'near-title.epub',
      'application/epub+zip',
      await readFile(fixture),
      bookId,
      'possible',
    );
    expect(adopted.statusCode).toBe(202);
    expect(adopted.json()).toMatchObject({ status: 'completed', bookId });
    const [metadata] = await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, bookId));
    expect(metadata).toMatchObject({ title, description: 'Preserve this metadata' });
    expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, bookId))).toHaveLength(1);
  });

  it('retains the upload-only author and series candidate policy with a bounded database lookup', async () => {
    const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder', allowedFormats: [] });
    const author = `Fixture Author ${randomUUID()}`;
    const series = `Fixture Series ${randomUUID()}`;
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/books/metadata-only',
      headers: authHeader(ctx.adminToken),
      payload: { libraryId: library.libraryId, title: 'The First Adventure', authors: [author], series: { name: series } },
    });
    expect(created.statusCode).toBe(201);
    const bookId = created.json<{ bookId: number }>().bookId;
    const matcher = ctx.app.get(MetadataOnlyBookService);
    const input = [{ libraryId: library.libraryId, title: 'Entirely Different Words', authors: [author], series: { name: series } }];
    const [normal] = await matcher.findIdentityMatches(input);
    const [upload] = await matcher.findIdentityMatches(input, { metadataOnly: true, includeSourceOnly: true });
    expect(normal?.matches).toEqual([]);
    expect(upload?.matches).toEqual([expect.objectContaining({ bookId, confirmed: false, reasons: expect.arrayContaining(['author', 'series']) })]);
  });

  it('adopts an EPUB, attaches PDF and audiobook, preserves identity and collection membership, and survives scans', async () => {
    const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder', allowedFormats: [] });
    const title = `Milestone 5 Adoption ${randomUUID()}`;
    const [admin] = await ctx.db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.isSuperuser, true)).limit(1);
    const metadataOnly = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/books/metadata-only',
      headers: authHeader(ctx.adminToken),
      payload: {
        libraryId: library.libraryId,
        title,
        authors: ['Milestone 5 Author'],
        description: 'Metadata survives file attachment.',
        publishedYear: 2020,
      },
    });
    expect(metadataOnly.statusCode).toBe(201);
    const bookId = metadataOnly.json<{ bookId: number }>().bookId;
    const [collection] = await ctx.db
      .insert(schema.collections)
      .values({ userId: admin!.id, name: `milestone-5-${randomUUID()}` })
      .returning({ id: schema.collections.id });
    await ctx.db.insert(schema.collectionBooks).values({ collectionId: collection!.id, bookId });

    const fixtureRoot = ctx.fixture.booksPath;
    const epubPath = await createEpubFixture(fixtureRoot, `upload-${randomUUID()}.epub`, { title });
    const epubBytes = await readFile(epubPath);
    const adopted = await uploadLibraryFile(ctx, library.libraryId, 'adoption.epub', 'application/epub+zip', epubBytes, bookId);
    expect(adopted.statusCode).toBe(202);
    expect(adopted.json()).toMatchObject({ status: 'completed', bookId });

    const detailAfterEpub = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/books/${bookId}`,
      headers: authHeader(ctx.adminToken),
    });
    expect(detailAfterEpub.statusCode).toBe(200);
    const epubFileId = detailAfterEpub.json<{ files: Array<{ id: number; format: string }> }>().files.find((file) => file.format === 'epub')!.id;
    const epubInfo = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/epub/${bookId}/info?fileId=${epubFileId}`,
      headers: authHeader(ctx.adminToken),
    });
    expect(epubInfo.statusCode).toBe(200);
    const epubChapter = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/epub/${bookId}/file/OPS/chapter.xhtml?fileId=${epubFileId}`,
      headers: authHeader(ctx.adminToken),
    });
    expect(epubChapter.statusCode).toBe(200);
    expect(epubChapter.body).toContain(title);
    const epubDownload = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/books/files/${epubFileId}/download`,
      headers: authHeader(ctx.adminToken),
    });
    expect(epubDownload.statusCode).toBe(200);
    expect(epubDownload.rawPayload).toEqual(epubBytes);

    const pdfPath = await createPdfFixture(fixtureRoot, `upload-${randomUUID()}.pdf`, 'Milestone 5 PDF');
    const pdfBytes = await readFile(pdfPath);
    const pdfAttached = await attachFile(ctx, bookId, 'edition.pdf', 'application/pdf', pdfBytes);
    expect(pdfAttached.statusCode).toBe(201);
    const pdfFileId = pdfAttached.json<{ id: number }>().id;
    const pdfRead = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/books/files/${pdfFileId}/serve`,
      headers: authHeader(ctx.adminToken),
    });
    expect(pdfRead.statusCode).toBe(200);
    expect(pdfRead.rawPayload).toEqual(pdfBytes);
    const pdfDownload = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/books/files/${pdfFileId}/download`,
      headers: authHeader(ctx.adminToken),
    });
    expect(pdfDownload.statusCode).toBe(200);
    expect(pdfDownload.rawPayload).toEqual(pdfBytes);

    const audioPath = await createM4bFixture(fixtureRoot, `upload-${randomUUID()}.m4b`, { title: 'Milestone 5 Audio', durationSeconds: 1 });
    const audioBytes = await readFile(audioPath);
    const audioAttached = await attachFile(ctx, bookId, 'edition.m4b', 'audio/mp4', audioBytes);
    expect(audioAttached.statusCode).toBe(201);
    const audioFileId = audioAttached.json<{ id: number }>().id;

    let manifest: { assets: Array<{ assetId: string }> } | undefined;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const response = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/audiobooks/${bookId}/manifest`,
        headers: authHeader(ctx.adminToken),
      });
      if (response.statusCode === 200) {
        manifest = response.json<{ assets: Array<{ assetId: string }> }>();
        if (manifest.assets.length > 0) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(manifest?.assets).toHaveLength(1);
    const audioStream = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/audiobooks/${bookId}/assets/${manifest!.assets[0]!.assetId}/content`,
      headers: { ...authHeader(ctx.adminToken), range: 'bytes=0-63' },
    });
    expect(audioStream.statusCode).toBe(206);
    expect(audioStream.rawPayload).toEqual(audioBytes.subarray(0, 64));
    const audioDownload = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/books/files/${audioFileId}/download`,
      headers: authHeader(ctx.adminToken),
    });
    expect(audioDownload.statusCode).toBe(200);
    expect(audioDownload.rawPayload).toEqual(audioBytes);

    const duplicate = await attachFile(ctx, bookId, 'duplicate.epub', 'application/epub+zip', epubBytes);
    expect(duplicate.statusCode).toBe(409);

    await triggerAndWaitForLibraryScan(ctx, library.libraryId);
    await triggerAndWaitForLibraryScan(ctx, library.libraryId);
    const [storedBook] = await ctx.db
      .select({ title: schema.bookMetadata.title, description: schema.bookMetadata.description })
      .from(schema.bookMetadata)
      .where(eq(schema.bookMetadata.bookId, bookId));
    const [membership] = await ctx.db
      .select({ bookId: schema.collectionBooks.bookId })
      .from(schema.collectionBooks)
      .where(and(eq(schema.collectionBooks.collectionId, collection!.id), eq(schema.collectionBooks.bookId, bookId)));
    const booksInLibrary = await ctx.db.select({ id: schema.books.id }).from(schema.books).where(eq(schema.books.libraryId, library.libraryId));
    const bookFiles = await ctx.db.select({ id: schema.bookFiles.id }).from(schema.bookFiles).where(eq(schema.bookFiles.bookId, bookId));

    expect(storedBook).toMatchObject({ title, description: 'Metadata survives file attachment.' });
    expect(membership).toEqual({ bookId });
    expect(booksInLibrary).toEqual([{ id: bookId }]);
    expect(bookFiles.map((file) => file.id)).toHaveLength(3);
  });
});
