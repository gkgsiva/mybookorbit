vi.mock('undici', async (importOriginal) => ({ ...(await importOriginal<typeof import('undici')>()), fetch: vi.fn() }));

import { eq } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { mkdir, stat, writeFile } from 'fs/promises';
import { join } from 'path';
import sharp from 'sharp';
import { fetch as undiciFetch } from 'undici';

import * as schema from '../src/db/schema';
import { BookCoverStore } from '../src/modules/book-cover-store/book-cover-store.service';
import {
  authHeader,
  closeReaderStateIsolationE2EContext,
  createLibraryWithFolder,
  createReaderStateIsolationE2EContext,
  type ReaderStateIsolationE2EContext,
} from './e2e/reader-state-isolation/reader-state-isolation-harness';

describe('author and series bulk discovery (e2e)', { timeout: 120_000 }, () => {
  let ctx!: ReaderStateIsolationE2EContext;

  beforeAll(async () => {
    ctx = await createReaderStateIsolationE2EContext();
  }, 60_000);

  afterAll(async () => {
    if (ctx) await closeReaderStateIsolationE2EContext(ctx);
  });

  it('creates metadata-only books once under concurrency and adds author and series source results idempotently', async () => {
    const library = await createLibraryWithFolder(ctx);
    const token = authHeader(ctx.adminToken);
    const authorName = `Milestone 6 Author ${randomUUID()}`;
    const northSeriesName = `${authorName} North`;
    const southSeriesName = `${authorName} South`;
    const providerId = `fixture-${randomUUID()}`;
    const coverUrl = 'https://93.184.216.34/north-2.png';
    const makeMetadata = (title: string, series?: { name: string; position: string }) => ({
      libraryId: library.libraryId,
      title,
      authors: [authorName],
      ...(series ? { series } : {}),
      ...(title === 'North 2' ? { coverUrl } : {}),
      providerIdentifiers: { fixture: title === 'North 2' ? providerId : `fixture-${randomUUID()}` },
    });

    const concurrentItem = makeMetadata('North 2', { name: northSeriesName, position: '2' });
    const coverBytes = await sharp({
      create: { width: 20, height: 30, channels: 4, background: { r: 12, g: 34, b: 56, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const coverStore = ctx.app.get(BookCoverStore);
    const saveCover = vi.spyOn(coverStore, 'saveExtracted');
    // Cover downloads go through undici so the checked address stays pinned, not through global fetch.
    const coverFetch = vi.mocked(undiciFetch).mockResolvedValue(new Response(new Uint8Array(coverBytes), { status: 200 }) as never);
    const createMetadata = (item: ReturnType<typeof makeMetadata>) =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/books/metadata-only',
        headers: token,
        payload: item,
      });

    try {
      const concurrentResponses = await Promise.all([createMetadata(concurrentItem), createMetadata(concurrentItem)]);
      expect(concurrentResponses.map((response) => response.statusCode)).toEqual([201, 201]);
      const concurrentResults = concurrentResponses.map((response) => response.json<{ bookId: number; outcome: string }>());
      const createdBookId = concurrentResults[0]!.bookId;
      expect(new Set(concurrentResults.map((result) => result.bookId)).size).toBe(1);
      expect(concurrentResults.map((result) => result.outcome).sort()).toEqual(['added', 'reused']);
      expect(saveCover).toHaveBeenCalledWith(createdBookId, 'ebook', expect.any(Buffer), { origin: 'provider', overwrite: true });
      await expect(coverStore.resolve(createdBookId, { variant: 'cover', medium: 'ebook' })).resolves.not.toBeNull();
    } finally {
      coverFetch.mockReset();
      saveCover.mockRestore();
    }

    const additionalBooks = [
      makeMetadata('North 1', { name: northSeriesName, position: '1' }),
      makeMetadata('South 1', { name: southSeriesName, position: '1' }),
      makeMetadata('Standalone'),
    ];
    const additionalResponses = await Promise.all(additionalBooks.map(createMetadata));
    expect(additionalResponses.map((response) => response.statusCode)).toEqual([201, 201, 201]);

    const [author] = await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, authorName));
    expect(author).toBeDefined();

    const fileDirectory = join(library.folderPath, 'existing-file-book');
    await mkdir(fileDirectory, { recursive: true });
    const filePath = join(fileDirectory, 'Existing.epub');
    await writeFile(filePath, 'file-backed fixture');
    const fileInfo = await stat(filePath);
    const [fileBackedBook] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: library.libraryId, libraryFolderId: library.libraryFolderId, folderPath: fileDirectory })
      .returning({ id: schema.books.id });
    expect(fileBackedBook).toBeDefined();
    await ctx.db.insert(schema.bookMetadata).values({ bookId: fileBackedBook!.id, title: 'Existing file-backed book' });
    await ctx.db.insert(schema.bookAuthors).values({ bookId: fileBackedBook!.id, authorId: author!.id, displayOrder: 0 });
    const [file] = await ctx.db
      .insert(schema.bookFiles)
      .values({
        bookId: fileBackedBook!.id,
        libraryFolderId: library.libraryFolderId,
        absolutePath: filePath,
        relPath: 'Existing.epub',
        ino: BigInt(fileInfo.ino),
        sizeBytes: fileInfo.size,
        format: 'epub',
      })
      .returning({ id: schema.bookFiles.id });
    await ctx.db.update(schema.books).set({ primaryFileId: file!.id }).where(eq(schema.books.id, fileBackedBook!.id));

    const createCollection = async (payload: Record<string, unknown>) => {
      const response = await ctx.app.inject({ method: 'POST', url: '/api/v1/collections', headers: token, payload });
      expect(response.statusCode).toBe(201);
      return response.json<{ id: number }>().id;
    };
    const authorCollectionId = await createCollection({
      name: `Author Collection ${randomUUID()}`,
      icon: 'user',
      libraryId: library.libraryId,
      type: 'author',
      authorId: author!.id,
    });
    const metadataAdd = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/collections/${authorCollectionId}/discover-books`,
      headers: token,
      payload: {
        authorId: author!.id,
        libraryId: library.libraryId,
        items: [makeMetadata('North 3', { name: northSeriesName, position: '3' })],
      },
    });
    expect(metadataAdd.statusCode).toBe(201);
    expect(metadataAdd.json()).toMatchObject({ selected: 1, processed: 1, added: 1, reused: 0, failed: 0, ambiguous: 0 });

    const sourceResponse = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/collections/${authorCollectionId}/source-books`,
      headers: token,
    });
    expect(sourceResponse.statusCode).toBe(200);
    const authorBookIds = sourceResponse.json<number[]>();
    expect(authorBookIds).toHaveLength(6);
    expect(authorBookIds).toContain(fileBackedBook!.id);

    const addAuthorBooks = () =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${authorCollectionId}/discover-books`,
        headers: token,
        payload: { authorId: author!.id, bookIds: authorBookIds },
      });
    const firstAdd = await addAuthorBooks();
    expect(firstAdd.statusCode).toBe(201);
    expect(firstAdd.json()).toMatchObject({
      selected: 6,
      processed: 6,
      reused: 5,
      alreadyInCollection: 1,
      failed: 0,
    });
    const repeatedAdd = await addAuthorBooks();
    expect(repeatedAdd.statusCode).toBe(201);
    expect(repeatedAdd.json()).toMatchObject({
      selected: 6,
      processed: 6,
      reused: 0,
      alreadyInCollection: 6,
      failed: 0,
    });

    const fileRecord = await ctx.db
      .select({ bookId: schema.bookFiles.bookId, absolutePath: schema.bookFiles.absolutePath })
      .from(schema.bookFiles)
      .where(eq(schema.bookFiles.bookId, fileBackedBook!.id));
    expect(fileRecord).toEqual([{ bookId: fileBackedBook!.id, absolutePath: filePath }]);

    const [northSeries] = await ctx.db.select().from(schema.bookSeries).where(eq(schema.bookSeries.name, northSeriesName));
    expect(northSeries).toBeDefined();
    const seriesCollectionId = await createCollection({
      name: `Series Collection ${randomUUID()}`,
      icon: 'library',
      libraryId: library.libraryId,
      type: 'series',
      seriesId: northSeries!.id,
    });
    const seriesSourceResponse = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/collections/${seriesCollectionId}/source-books`,
      headers: token,
    });
    const northBookIds = seriesSourceResponse.json<number[]>();
    const expectedNorthOrder = await ctx.db
      .select({ bookId: schema.bookSeriesMemberships.bookId })
      .from(schema.bookSeriesMemberships)
      .where(eq(schema.bookSeriesMemberships.seriesId, northSeries!.id))
      .orderBy(schema.bookSeriesMemberships.seriesIndex, schema.bookSeriesMemberships.bookId);
    expect(northBookIds).toEqual(expectedNorthOrder.map((row) => row.bookId));
    expect(northBookIds).toHaveLength(3);

    const seriesAdd = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/collections/${seriesCollectionId}/discover-books`,
      headers: token,
      payload: { seriesId: northSeries!.id, bookIds: northBookIds },
    });
    expect(seriesAdd.statusCode).toBe(201);
    expect(seriesAdd.json()).toMatchObject({ selected: 3, reused: 3, alreadyInCollection: 0, failed: 0 });

    const otherLibrary = await createLibraryWithFolder(ctx);
    const wrongLibrary = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/collections/${authorCollectionId}/discover-books`,
      headers: token,
      payload: { authorId: author!.id, libraryId: otherLibrary.libraryId, bookIds: [authorBookIds[0]] },
    });
    expect(wrongLibrary.statusCode).toBe(400);
  });
});
