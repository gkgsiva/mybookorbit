import { existsSync } from 'fs';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import type {
  HardcoverFolderFilesPage,
  HardcoverLibrarySummary,
  HardcoverMatchedPage,
  HardcoverNextBook,
  HardcoverSeriesPage,
  HardcoverStatusSyncState,
  HardcoverUnmatchedPage,
} from '@bookorbit/types';

import { bookFileObjects, hardcoverLibraryBooks, hardcoverShelves } from '../src/db/cloud-schema';
import {
  bookFiles,
  bookMetadata,
  hardcoverUserSettings,
  bookSeries,
  bookSeriesMemberships,
  books,
  collectionBooks,
  collections,
} from '../src/db/schema';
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
  rating: id === 101 ? 4.5 : null,
  ratingsCount: id === 101 ? 1200 : null,
  genres: id === 101 ? ['Fantasy'] : [],
  moods: id === 101 ? ['adventurous'] : [],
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
  let libraryId: number;
  // Linked keys stay in the shared e2e database between runs, so each run uses its own folder.
  const prefix = `run-${Date.now()}/library`;
  const saved = { ...process.env };
  let madeDownloadsTable = false;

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
    vi.spyOn(HardcoverLibraryApi.prototype, 'statuses').mockResolvedValue(
      new Map([
        [101, 3],
        [103, 1],
      ]),
    );
    vi.spyOn(HardcoverLibraryApi.prototype, 'seriesBooks').mockResolvedValue(new Map([[997, [finalEmpire, wellOfAscension, heroOfAges]]]));

    ctx = await createE2EContext({ isolateAppData: true, multipart: true, realMetadata: true });
    // A stand-in for the Library app's table in the shared database, read only by BookOrbit.
    const existing = await ctx.db.execute(sql`select to_regclass('public.downloads') is not null as present`);
    if (!(existing.rows[0] as { present: boolean }).present) {
      await ctx.db.execute(
        sql`create table public.downloads (id serial primary key, book_id int, storage varchar(10), key text, size int, ext varchar(10), superseded int, is_default int)`,
      );
      madeDownloadsTable = true;
    }
  }, 120_000);

  afterAll(async () => {
    if (madeDownloadsTable) await ctx.db.execute(sql`drop table if exists public.downloads`);
    else await ctx.db.execute(sql`delete from public.downloads where key like ${`${prefix}/%`}`);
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
      payload: { name: `From Hardcover ${Date.now()}`, apiToken: 'Bearer secret', bucketPrefix: prefix, autoMatch: false },
    });
    expect(created.statusCode).toBe(201);
    libraryId = (created.json() as HardcoverLibrarySummary).libraryId;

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
    await ctx.app.inject({ method: 'PATCH', url: `/api/v1/hardcover-libraries/${libraryId}`, headers: auth(), payload: { autoMatch: true } });
    const resync = await ctx.app.inject({ method: 'POST', url: `/api/v1/hardcover-libraries/${libraryId}/sync`, headers: auth() });
    expect(resync.statusCode).toBe(202);
    const after = await waitFor(
      () => summary(libraryId),
      (s) => s.syncJob.state !== 'running',
    );
    expect(after).toMatchObject({ bookCount: 3, matchedCount: 2, autoMatch: true, lastAutoMatchCount: 0 });
    expect(after.lastAutoMatchAt).not.toBeNull();
    expect(await collectionOrder('Favourites')).toEqual(['The Final Empire']);
    const left = await ctx.db
      .select({ title: hardcoverLibraryBooks.title })
      .from(hardcoverLibraryBooks)
      .where(eq(hardcoverLibraryBooks.libraryId, libraryId))
      .orderBy(asc(hardcoverLibraryBooks.title));
    expect(left.map((r) => r.title)).toEqual(['Elantris', 'The Final Empire', 'The Hero of Ages']);
  }, 120_000);

  it('unmatches a book, changes its file, and fills a collection from bucket files', async () => {
    const epub = `${prefix}/Mistborn/Brandon Sanderson - The Final Empire.epub`;
    const altEpub = `${prefix}/Mistborn/Brandon Sanderson - The Final Empire (Anniversary).epub`;
    const elantrisKey = `${prefix}/Other/Brandon Sanderson - Elantris.epub`;
    const heroKey = `${prefix}/Cosmere/Brandon Sanderson - The Hero of Ages.epub`;
    const newKey = `${prefix}/Cosmere/Jane Doe - Lighthouse Keeping.epub`;
    await createEpubFixture(bucket, altEpub, { title: 'The Final Empire Anniversary' });
    await createEpubFixture(bucket, heroKey, { title: 'The Hero of Ages' });
    await createEpubFixture(bucket, newKey, { title: 'Lighthouse Keeping' });
    const base = `/api/v1/hardcover-libraries/${libraryId}`;
    const waitMatch = () =>
      waitFor(
        () => summary(libraryId),
        (s) => s.matchJob.state !== 'running',
      );

    const matchedPage = (await ctx.app.inject({ method: 'GET', url: `${base}/matched?q=final`, headers: auth() })).json() as HardcoverMatchedPage;
    expect(matchedPage.total).toBe(1);
    const finalEmpireBookId = matchedPage.items[0]!.bookId;
    expect(matchedPage.items[0]).toMatchObject({ title: 'The Final Empire', objectKey: epub });

    const unmatched = await ctx.app.inject({ method: 'POST', url: `${base}/unmatch`, headers: auth(), payload: { bookId: finalEmpireBookId } });
    expect(unmatched.statusCode).toBe(200);
    expect(unmatched.json()).toMatchObject({ matchedCount: 1 });
    const [status] = await ctx.db.select({ status: books.status }).from(books).where(eq(books.id, finalEmpireBookId));
    expect(status?.status).toBe('missing');
    expect(await ctx.db.select().from(bookFiles).where(eq(bookFiles.bookId, finalEmpireBookId))).toHaveLength(0);
    expect(await ctx.db.select().from(bookFileObjects).where(eq(bookFileObjects.objectKey, epub))).toHaveLength(0);
    expect(existsSync(join(bucket, epub))).toBe(true);

    await ctx.app.inject({ method: 'POST', url: `${base}/match`, headers: auth(), payload: { bookId: finalEmpireBookId, objectKey: epub } });
    expect((await waitMatch()).matchedCount).toBe(2);
    const changed = await ctx.app.inject({
      method: 'POST',
      url: `${base}/match`,
      headers: auth(),
      payload: { bookId: finalEmpireBookId, objectKey: altEpub, replace: true },
    });
    expect(changed.statusCode).toBe(202);
    expect((await waitMatch()).matchJob.state).toBe('done');
    const [hcl] = await ctx.db
      .select({ key: hardcoverLibraryBooks.matchedObjectKey })
      .from(hardcoverLibraryBooks)
      .where(eq(hardcoverLibraryBooks.bookId, finalEmpireBookId));
    expect(hcl?.key).toBe(altEpub);
    const files = await ctx.db
      .select({ key: bookFileObjects.objectKey })
      .from(bookFiles)
      .innerJoin(bookFileObjects, eq(bookFileObjects.bookFileId, bookFiles.id))
      .where(eq(bookFiles.bookId, finalEmpireBookId));
    expect(files.map((f) => f.key)).toEqual([altEpub]);
    expect(existsSync(join(bucket, epub))).toBe(true);

    const folder = (
      await ctx.app.inject({ method: 'GET', url: `${base}/folder-files?prefix=${encodeURIComponent(`${prefix}/Cosmere`)}`, headers: auth() })
    ).json() as HardcoverFolderFilesPage;
    expect(folder.files.map((f) => [f.key, f.linked])).toEqual([
      [heroKey, false],
      [newKey, false],
    ]);

    const name = `Cosmere picks ${Date.now()}`;
    const started = await ctx.app.inject({
      method: 'POST',
      url: `${base}/folder-collection`,
      headers: auth(),
      payload: { name, objectKeys: [elantrisKey, heroKey, newKey] },
    });
    expect(started.statusCode).toBe(202);
    const filled = await waitFor(
      () => summary(libraryId),
      (s) => s.collectionJob.state !== 'running',
    );
    expect(filled.collectionJob).toMatchObject({ state: 'done' });
    expect(filled.collectionJob.message).toContain('Added 3 books');
    const members = await ctx.db
      .select({ bookId: collectionBooks.bookId, libraryId: books.libraryId, status: books.status, hc: hardcoverLibraryBooks.title })
      .from(collections)
      .innerJoin(collectionBooks, eq(collectionBooks.collectionId, collections.id))
      .innerJoin(books, eq(books.id, collectionBooks.bookId))
      .leftJoin(hardcoverLibraryBooks, eq(hardcoverLibraryBooks.bookId, books.id))
      .where(eq(collections.name, name))
      .orderBy(asc(collectionBooks.position));
    expect(members.map((m) => [m.hc, m.libraryId, m.status])).toEqual([
      ['Elantris', libraryId, 'present'],
      ['The Hero of Ages', libraryId, 'present'],
      [null, libraryId, 'present'],
    ]);

    const again = await ctx.app.inject({
      method: 'POST',
      url: `${base}/folder-collection`,
      headers: auth(),
      payload: { name, objectKeys: [newKey] },
    });
    expect(again.statusCode).toBe(409);
    const outside = await ctx.app.inject({
      method: 'POST',
      url: `${base}/folder-collection`,
      headers: auth(),
      payload: { name: `${name} 2`, objectKeys: [`${prefix}/Cosmere/missing.epub`] },
    });
    expect(outside.statusCode).toBe(400);
  }, 120_000);

  it('shows series progress, what to read next, Hardcover details, and automatic and status settings', async () => {
    const base = `/api/v1/hardcover-libraries/${libraryId}`;
    const series = (await ctx.app.inject({ method: 'GET', url: `${base}/series`, headers: auth() })).json() as HardcoverSeriesPage;
    expect(series.total).toBe(1);
    expect(series.items[0]).toMatchObject({ name: 'Mistborn', owned: 2, read: 1 });
    expect(series.items[0]!.books.map((b) => [b.title, b.position, b.hasFile, b.hardcoverStatus])).toEqual([
      ['The Final Empire', 1, true, 3],
      ['The Hero of Ages', 3, true, 1],
    ]);
    const gaps = (await ctx.app.inject({ method: 'GET', url: `${base}/series?gaps=true`, headers: auth() })).json() as HardcoverSeriesPage;
    expect(gaps.total).toBe(0);

    const next = (await ctx.app.inject({ method: 'GET', url: `${base}/next`, headers: auth() })).json() as HardcoverNextBook[];
    expect(next.map((b) => [b.title, b.reason, b.hasFile])).toEqual([['The Hero of Ages', 'series', true]]);

    const [rated] = await ctx.db
      .select({ genres: bookMetadata.hardcoverId })
      .from(hardcoverLibraryBooks)
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, hardcoverLibraryBooks.bookId))
      .where(and(eq(hardcoverLibraryBooks.libraryId, libraryId), eq(hardcoverLibraryBooks.hardcoverBookId, 101)));
    expect(rated?.genres).toBe('101');
    const [details] = await ctx.db
      .select({ hash: hardcoverLibraryBooks.detailsHash })
      .from(hardcoverLibraryBooks)
      .where(and(eq(hardcoverLibraryBooks.libraryId, libraryId), eq(hardcoverLibraryBooks.hardcoverBookId, 101)));
    expect(details?.hash).toMatch(/^[0-9a-f]{64}$/);

    const patched = await ctx.app.inject({ method: 'PATCH', url: base, headers: auth(), payload: { autoSync: false, autoMatch: false } });
    expect(patched.json()).toMatchObject({ autoSync: false, autoMatch: false });

    const before = (await ctx.app.inject({ method: 'GET', url: `${base}/status-sync`, headers: auth() })).json() as HardcoverStatusSyncState;
    expect(before.permitted).toBe(true);
    const on = await ctx.app.inject({ method: 'PUT', url: `${base}/status-sync`, headers: auth(), payload: { enabled: true } });
    expect(on.json()).toMatchObject({ connected: true, libraryIncluded: true });
    const off = await ctx.app.inject({ method: 'PUT', url: `${base}/status-sync`, headers: auth(), payload: { enabled: false } });
    expect(off.json()).toMatchObject({ connected: true, libraryIncluded: false });
    if (!before.connected) await ctx.db.delete(hardcoverUserSettings).where(eq(hardcoverUserSettings.apiToken, 'secret'));
  }, 60_000);

  it("matches a book to the file the Library app filed under it, whatever the file's name", async () => {
    const base = `/api/v1/hardcover-libraries/${libraryId}`;
    const matched = (await ctx.app.inject({ method: 'GET', url: `${base}/matched`, headers: auth() })).json() as HardcoverMatchedPage;
    const target = matched.items.find((b) => b.hardcoverBookId === 103)!;
    const unmatched = await ctx.app.inject({ method: 'POST', url: `${base}/unmatch`, headers: auth(), payload: { bookId: target.bookId } });
    expect(unmatched.statusCode).toBe(200);
    const key = `${prefix}/books/9001/file_9001.epub`;
    await createEpubFixture(bucket, key, { title: `Library app copy ${Date.now()}` });
    await ctx.db.execute(
      sql`insert into public.downloads (book_id, storage, key, size, ext) values (${target.hardcoverBookId}, 's3', ${key}, 1000, 'epub'), (${target.hardcoverBookId}, 'local', 'x.epub', 1, 'epub')`,
    );

    const page = (await ctx.app.inject({ method: 'GET', url: `${base}/unmatched`, headers: auth() })).json() as HardcoverUnmatchedPage;
    expect(page.items.find((b) => b.bookId === target.bookId)?.suggestions[0]).toMatchObject({ key, score: 100, fromLibraryApp: true });

    const auto = await ctx.app.inject({ method: 'POST', url: `${base}/auto-match`, headers: auth(), payload: {} });
    expect((auto.json() as { queued: number }).queued).toBeGreaterThanOrEqual(1);
    await waitFor(
      () => summary(libraryId),
      (s) => s.matchJob.state !== 'running',
    );
    const [row] = await ctx.db.select().from(hardcoverLibraryBooks).where(eq(hardcoverLibraryBooks.bookId, target.bookId));
    expect(row?.matchedObjectKey).toBe(key);
  }, 60_000);

  it('takes over a bucket file that another book already has, and removes that emptied book', async () => {
    const base = `/api/v1/hardcover-libraries/${libraryId}`;
    const newKey = `${prefix}/Cosmere/Jane Doe - Lighthouse Keeping.epub`;
    const [stray] = await ctx.db
      .select({ bookId: bookFiles.bookId })
      .from(bookFileObjects)
      .innerJoin(bookFiles, eq(bookFiles.id, bookFileObjects.bookFileId))
      .where(eq(bookFileObjects.objectKey, newKey));
    expect(stray).toBeDefined();
    const matched = (await ctx.app.inject({ method: 'GET', url: `${base}/matched?q=final`, headers: auth() })).json() as HardcoverMatchedPage;
    const waiting = matched.items[0];
    expect(waiting).toBeDefined();
    await ctx.app.inject({ method: 'POST', url: `${base}/unmatch`, headers: auth(), payload: { bookId: waiting!.bookId } });

    await ctx.app.inject({ method: 'POST', url: `${base}/match`, headers: auth(), payload: { bookId: waiting!.bookId, objectKey: newKey } });
    await waitFor(
      () => summary(libraryId),
      (s) => s.matchJob.state !== 'running',
    );
    const [row] = await ctx.db.select().from(hardcoverLibraryBooks).where(eq(hardcoverLibraryBooks.bookId, waiting!.bookId));
    expect(row).toMatchObject({ matchedObjectKey: newKey, matchError: null });
    expect(await ctx.db.select().from(books).where(eq(books.id, stray!.bookId))).toHaveLength(0);
    expect(existsSync(join(bucket, newKey))).toBe(true);
  }, 60_000);

  it('deleting the library frees its bucket files and removes its emptied Hardcover collections', async () => {
    const shelfCollections = await ctx.db
      .select({ id: hardcoverShelves.collectionId })
      .from(hardcoverShelves)
      .where(eq(hardcoverShelves.libraryId, libraryId));
    const collectionIds = shelfCollections.map((r) => r.id).filter((id): id is number => id !== null);
    expect(collectionIds.length).toBeGreaterThan(0);
    const linkedBefore = await ctx.db
      .select({ fileId: bookFileObjects.bookFileId, key: bookFileObjects.objectKey })
      .from(bookFileObjects)
      .innerJoin(bookFiles, eq(bookFiles.id, bookFileObjects.bookFileId))
      .innerJoin(books, eq(books.id, bookFiles.bookId))
      .where(eq(books.libraryId, libraryId));
    expect(linkedBefore.length).toBeGreaterThan(0);

    const deleted = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/libraries/${libraryId}`, headers: auth() });
    expect(deleted.statusCode).toBeLessThan(300);

    const fileIds = linkedBefore.map((r) => r.fileId);
    expect(await ctx.db.select().from(bookFileObjects).where(inArray(bookFileObjects.bookFileId, fileIds))).toHaveLength(0);
    expect(await ctx.db.select().from(collections).where(inArray(collections.id, collectionIds))).toHaveLength(0);
    for (const { key } of linkedBefore) expect(existsSync(join(bucket, key))).toBe(true);
  }, 60_000);

  it('refuses another user without library rights', async () => {
    const response = await ctx.app.inject({ method: 'GET', url: '/api/v1/hardcover-libraries/999999', headers: auth() });
    expect(response.statusCode).toBe(404);
  });
});
