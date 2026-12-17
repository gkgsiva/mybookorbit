import { existsSync } from 'fs';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { and, asc, eq } from 'drizzle-orm';

import type { HardcoverLibrarySummary, HardcoverUnmatchedPage } from '@bookorbit/types';

import { bookFileObjects, hardcoverLibraryBooks, hardcoverShelves } from '../src/db/cloud-schema';
import { bookMetadata, bookSeries, bookSeriesMemberships, books, collectionBooks, collections } from '../src/db/schema';
import { HardcoverLibraryApi, type HcBook } from '../src/modules/hardcover-library/hardcover-library.api';
import { closeE2EContext, createE2EContext, type E2EContext } from './e2e/app-harness';
import { createEpubFixture, writeFixtureFile } from './e2e/reader-state-isolation/reader-state-isolation-fixture-builder';

const book = (id: number, title: string, series?: { id: number; name: string; position: number; count: number }): HcBook => ({
  id,
  title,
  authors: ['Brandon Sanderson'],
  series: series ? [series] : [],
  pages: 500,
  releaseYear: 2006,
  description: null,
});

const mistborn = (position: number, title: string, id: number) => book(id, title, { id: 997, name: 'Mistborn', position, count: 3 });
const finalEmpire = mistborn(1, 'The Final Empire', 101);
const wellOfAscension = mistborn(2, 'The Well of Ascension', 102);
const heroOfAges = mistborn(3, 'The Hero of Ages', 103);
const elantris = book(200, 'Elantris');

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting');
}

describe('Hardcover library (e2e)', () => {
  let ctx: E2EContext;
  let root: string;
  let bucket: string;
  let listBooks: HcBook[];
  // Linked keys stay in the shared e2e database between runs, so each run uses its own folder.
  const prefix = `run-${Date.now()}/library`;
  const saved = { ...process.env };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'hcl-e2e-'));
    bucket = join(root, 'bucket');
    process.env.STORAGE_DRIVER = 'filesystem';
    process.env.STORAGE_FILESYSTEM_ROOT = bucket;
    process.env.LIBRARY_BROWSE_ROOT = join(root, 'browse');
    process.env.TMP_DIR = join(root, 'tmp');
    process.env.CLOUD_SYNC_INTERVAL_MS = '3600000';
    await createEpubFixture(bucket, `${prefix}/Mistborn/Brandon Sanderson - The Final Empire.epub`, { title: 'The Final Empire' });
    // The same book as a PDF must not stop the EPUB from being matched automatically.
    await writeFixtureFile(bucket, `${prefix}/Mistborn/Brandon Sanderson - The Final Empire.pdf`, '%PDF-1.4');
    await createEpubFixture(bucket, `${prefix}/Other/Brandon Sanderson - Elantris.epub`, { title: 'Elantris' });

    listBooks = [elantris, finalEmpire];
    vi.spyOn(HardcoverLibraryApi.prototype, 'me').mockResolvedValue({ username: 'reader', lists: [{ id: 7, name: 'Favourites' }] });
    vi.spyOn(HardcoverLibraryApi.prototype, 'listBooks').mockImplementation(() => Promise.resolve(new Map([[7, listBooks]])));
    vi.spyOn(HardcoverLibraryApi.prototype, 'statusBooks').mockResolvedValue([{ status: 1, book: heroOfAges }]);
    vi.spyOn(HardcoverLibraryApi.prototype, 'series').mockResolvedValue({ followed: [{ id: 997, name: 'Mistborn', count: 3 }], read: [] });
    vi.spyOn(HardcoverLibraryApi.prototype, 'seriesBooks').mockResolvedValue(new Map([[997, [finalEmpire, wellOfAscension, heroOfAges]]]));

    ctx = await createE2EContext({ isolateAppData: true, multipart: true, realMetadata: true });
  }, 120_000);

  afterAll(async () => {
    await closeE2EContext(ctx);
    vi.restoreAllMocks();
    process.env = saved;
    await rm(root, { recursive: true, force: true });
  });

  const auth = () => ({ authorization: `Bearer ${ctx.adminToken}` });
  const summary = async (libraryId: number) =>
    (await ctx.app.inject({ method: 'GET', url: `/api/v1/hardcover-libraries/${libraryId}`, headers: auth() })).json() as HardcoverLibrarySummary;

  it('creates the library, its unmatched books, series and collections, then matches a bucket file in place', async () => {
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/hardcover-libraries',
      headers: auth(),
      payload: { name: `From Hardcover ${Date.now()}`, apiToken: 'Bearer secret', bucketPrefix: prefix },
    });
    expect(created.statusCode).toBe(201);
    const { libraryId } = created.json() as HardcoverLibrarySummary;

    const synced = await waitFor(
      () => summary(libraryId),
      (s) => s.syncJob.state !== 'running',
    );
    expect(synced.syncJob).toMatchObject({ state: 'done' });
    expect(synced).toMatchObject({
      bookCount: 4,
      matchedCount: 0,
      listCount: 2,
      seriesCount: 1,
      bucketPrefix: `${prefix}/`,
      hardcoverUsername: 'reader',
    });

    const rows = await ctx.db
      .select({ status: books.status, title: bookMetadata.title, hardcoverId: bookMetadata.hardcoverId })
      .from(books)
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(eq(books.libraryId, libraryId))
      .orderBy(asc(bookMetadata.title));
    expect(rows.map((r) => [r.title, r.status, r.hardcoverId])).toEqual([
      ['Elantris', 'missing', '200'],
      ['The Final Empire', 'missing', '101'],
      ['The Hero of Ages', 'missing', '103'],
      ['The Well of Ascension', 'missing', '102'],
    ]);

    const seriesRows = await ctx.db
      .select({ index: bookSeriesMemberships.seriesIndex })
      .from(bookSeriesMemberships)
      .innerJoin(bookSeries, eq(bookSeries.id, bookSeriesMemberships.seriesId))
      .innerJoin(books, eq(books.id, bookSeriesMemberships.bookId))
      .where(and(eq(bookSeries.name, 'Mistborn'), eq(books.libraryId, libraryId)));
    expect(seriesRows.map((r) => r.index).sort()).toEqual(['1', '2', '3']);

    const collectionOrder = async (name: string) =>
      (
        await ctx.db
          .select({ title: bookMetadata.title })
          .from(hardcoverShelves)
          .innerJoin(collections, eq(collections.id, hardcoverShelves.collectionId))
          .innerJoin(collectionBooks, eq(collectionBooks.collectionId, collections.id))
          .innerJoin(bookMetadata, eq(bookMetadata.bookId, collectionBooks.bookId))
          .where(and(eq(hardcoverShelves.libraryId, libraryId), eq(hardcoverShelves.name, name)))
          .orderBy(asc(collectionBooks.position))
      ).map((r) => r.title);
    expect(await collectionOrder('Favourites')).toEqual(['Elantris', 'The Final Empire']);
    expect(await collectionOrder('Mistborn')).toEqual(['The Final Empire', 'The Well of Ascension', 'The Hero of Ages']);
    expect(await collectionOrder('Want to read')).toEqual(['The Hero of Ages']);

    const page = (
      await ctx.app.inject({ method: 'GET', url: `/api/v1/hardcover-libraries/${libraryId}/unmatched?q=final`, headers: auth() })
    ).json() as HardcoverUnmatchedPage;
    expect(page.total).toBe(1);
    expect(page.items[0]?.suggestions[0]).toMatchObject({ key: `${prefix}/Mistborn/Brandon Sanderson - The Final Empire.epub`, score: 100 });

    const auto = await ctx.app.inject({ method: 'POST', url: `/api/v1/hardcover-libraries/${libraryId}/auto-match`, headers: auth(), payload: {} });
    expect(auto.json()).toEqual({ queued: 2 });
    const matched = await waitFor(
      () => summary(libraryId),
      (s) => s.matchJob.state !== 'running',
    );
    expect(matched.matchJob.state).toBe('done');
    expect(matched.matchedCount).toBe(2);

    const linked = await ctx.db
      .select({ key: bookFileObjects.objectKey })
      .from(bookFileObjects)
      .innerJoin(hardcoverLibraryBooks, eq(hardcoverLibraryBooks.matchedObjectKey, bookFileObjects.objectKey))
      .where(eq(hardcoverLibraryBooks.libraryId, libraryId))
      .orderBy(asc(bookFileObjects.objectKey));
    expect(linked.map((r) => r.key)).toEqual([
      `${prefix}/Mistborn/Brandon Sanderson - The Final Empire.epub`,
      `${prefix}/Other/Brandon Sanderson - Elantris.epub`,
    ]);
    expect(existsSync(join(bucket, `${prefix}/Mistborn/Brandon Sanderson - The Final Empire.epub`))).toBe(true);

    // Elantris leaves the list: its book stays because it has a file now. The Well of Ascension
    // leaves the series and, having no file, goes.
    listBooks = [finalEmpire];
    vi.spyOn(HardcoverLibraryApi.prototype, 'seriesBooks').mockResolvedValue(new Map([[997, [finalEmpire, heroOfAges]]]));
    const resync = await ctx.app.inject({ method: 'POST', url: `/api/v1/hardcover-libraries/${libraryId}/sync`, headers: auth() });
    expect(resync.statusCode).toBe(202);
    const after = await waitFor(
      () => summary(libraryId),
      (s) => s.syncJob.state !== 'running',
    );
    expect(after).toMatchObject({ bookCount: 3, matchedCount: 2 });
    expect(await collectionOrder('Favourites')).toEqual(['The Final Empire']);
    const left = await ctx.db
      .select({ title: hardcoverLibraryBooks.title })
      .from(hardcoverLibraryBooks)
      .where(eq(hardcoverLibraryBooks.libraryId, libraryId))
      .orderBy(asc(hardcoverLibraryBooks.title));
    expect(left.map((r) => r.title)).toEqual(['Elantris', 'The Final Empire', 'The Hero of Ages']);
  }, 120_000);

  it('refuses another user without library rights', async () => {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/v1/hardcover-libraries/999999', headers: auth() });
    expect(response.statusCode).toBe(404);
  });
});
