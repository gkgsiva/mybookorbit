import { randomUUID } from 'crypto';
import { eq } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import {
  authHeader,
  closeReaderStateIsolationE2EContext,
  createLibraryWithFolder,
  createReaderStateIsolationE2EContext,
  createUserAndLogin,
  grantLibraryAccess,
  type CreatedLibrary,
  type ReaderStateIsolationE2EContext,
  type TestUserSession,
} from './e2e/reader-state-isolation/reader-state-isolation-harness';
import {
  Permission,
  type KoreaderCatalogBookDetail,
  type KoreaderCatalogDashboardResponse,
  type KoreaderCatalogDashboardSectionResponse,
  type KoreaderCatalogDiscoverResponse,
  type KoreaderCatalogManifestPage,
  type KoreaderCatalogSectionResponse,
} from '@bookorbit/types';

const TOKEN = `collcat${randomUUID().slice(0, 8)}`;
const KOREADER_USERNAME = `collections-only-${randomUUID().slice(0, 8)}`;
const KOREADER_PASSWORD = 'CollectionsOnlyPass123';

type BooksPage = { items: { id: number }[]; total: number };

describe('KOReader catalog showing only collections (e2e)', { timeout: 300_000 }, () => {
  let ctx!: ReaderStateIsolationE2EContext;
  let open!: CreatedLibrary;
  let closed!: CreatedLibrary;
  let reader!: TestUserSession;
  let editor!: TestUserSession;
  let inoCounter = 2_000_000n;
  let seriesId!: number;
  const books: Record<string, number> = {};
  const collections: Record<string, number> = {};

  async function seedBook(target: CreatedLibrary, key: string, opts: { files?: boolean; seriesIndex?: string; status?: 'reading' | 'read' } = {}) {
    const withFiles = opts.files ?? true;
    const folder = `${target.folderPath}/${key}-${randomUUID()}`;
    const [book] = await ctx.db
      .insert(schema.books)
      .values({
        libraryId: target.libraryId,
        status: 'present',
        ...(withFiles ? { libraryFolderId: target.libraryFolderId, folderPath: folder } : {}),
      })
      .returning({ id: schema.books.id });
    const bookId = book!.id;
    books[key] = bookId;
    await ctx.db
      .insert(schema.bookMetadata)
      .values({ bookId, title: `${TOKEN} ${key}`, ...(opts.seriesIndex ? { seriesId, seriesIndex: opts.seriesIndex } : {}) });
    if (opts.seriesIndex) await ctx.db.insert(schema.bookSeriesMemberships).values({ bookId, seriesId, seriesIndex: opts.seriesIndex });
    const [author] = await ctx.db
      .insert(schema.authors)
      .values({ name: `${TOKEN} author of ${key}` })
      .returning({ id: schema.authors.id });
    await ctx.db.insert(schema.bookAuthors).values({ bookId, authorId: author!.id, displayOrder: 0 });
    if (withFiles) {
      inoCounter += 1n;
      await ctx.db.insert(schema.bookFiles).values({
        bookId,
        libraryFolderId: target.libraryFolderId,
        absolutePath: `${folder}/book.epub`,
        relPath: `${key}/book.epub`,
        ino: inoCounter,
        format: 'epub',
        role: 'content',
        sizeBytes: 2048,
      });
    }
    if (opts.status) await ctx.db.insert(schema.userBookStatus).values({ userId: reader.userId, bookId, status: opts.status, source: 'manual' });
  }

  async function seedCollection(key: string, owner: TestUserSession, library: CreatedLibrary, isPublic: boolean, members: string[]) {
    const [row] = await ctx.db
      .insert(schema.collections)
      .values({ userId: owner.userId, name: `${TOKEN} ${key}`, isPublic })
      .returning({ id: schema.collections.id });
    collections[key] = row!.id;
    await ctx.db.insert(schema.collectionHierarchy).values({ collectionId: row!.id, libraryId: library.libraryId });
    await ctx.db.insert(schema.collectionBooks).values(members.map((member) => ({ collectionId: row!.id, bookId: books[member]! })));
  }

  async function catalog<T>(path: string): Promise<T> {
    const response = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/koreader/plugin/catalog${path}`,
      headers: { 'x-auth-user': KOREADER_USERNAME, 'x-auth-key': KOREADER_PASSWORD },
    });
    expect(response.statusCode, `${path}: ${response.body}`).toBe(200);
    return response.json() as T;
  }

  const sorted = (items: { id: number }[]) => items.map((item) => item.id).sort((a, b) => a - b);
  const ids = (...keys: string[]) => keys.map((key) => books[key]!).sort((a, b) => a - b);
  const SHOWN = ['mine', 'shared', 'series-1', 'series-2'];

  beforeAll(async () => {
    ctx = await createReaderStateIsolationE2EContext();
    open = await createLibraryWithFolder(ctx, { name: `${TOKEN} Open` });
    closed = await createLibraryWithFolder(ctx, { name: `${TOKEN} Closed` });
    reader = await createUserAndLogin(ctx, { permissions: [Permission.KoreaderSync] });
    editor = await createUserAndLogin(ctx, { permissions: [] });
    await grantLibraryAccess(ctx, reader.userId, open.libraryId);

    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/koreader/credentials',
      headers: authHeader(reader.accessToken),
      payload: { username: KOREADER_USERNAME, password: KOREADER_PASSWORD },
    });
    expect([200, 201]).toContain(created.statusCode);

    const [series] = await ctx.db
      .insert(schema.bookSeries)
      .values({ name: `${TOKEN} Series`, normalizedName: `${TOKEN} series` })
      .returning({ id: schema.bookSeries.id });
    seriesId = series!.id;

    await seedBook(open, 'mine', { status: 'reading' });
    await seedBook(open, 'mine-without-file', { files: false });
    await seedBook(open, 'shared');
    await seedBook(open, 'in-private-collection');
    await seedBook(open, 'in-no-collection', { status: 'reading' });
    await seedBook(open, 'series-1', { seriesIndex: '1', status: 'read' });
    await seedBook(open, 'series-2', { seriesIndex: '2' });
    await seedBook(open, 'series-3', { seriesIndex: '3' });
    await seedBook(closed, 'in-closed-library');

    await seedCollection('Mine', reader, open, false, ['mine', 'mine-without-file', 'series-1', 'series-2']);
    await seedCollection('Shared', editor, open, true, ['shared', 'mine']);
    await seedCollection('Someone elses', editor, open, false, ['in-private-collection']);
    await seedCollection('Closed', editor, closed, true, ['in-closed-library']);
    await ctx.db.insert(schema.smartScopes).values({
      userId: reader.userId,
      name: `${TOKEN} Everything`,
      filter: { type: 'group', join: 'AND', rules: [{ type: 'rule', field: 'title', operator: 'contains', value: TOKEN }] },
    });
  }, 300_000);

  afterAll(async () => {
    if (!ctx) return;
    for (const id of Object.values(collections)) await ctx.db.delete(schema.collections).where(eq(schema.collections.id, id));
    await closeReaderStateIsolationE2EContext(ctx);
  });

  it("lists the reader's own collections and the shared ones they can open", async () => {
    const section = await catalog<KoreaderCatalogSectionResponse>('/sections/collections');
    const own = section.items.filter((item) => item.title.startsWith(TOKEN));
    expect(own.map((item) => [item.id, item.count])).toEqual([
      [String(collections['Mine']), 3],
      [String(collections['Shared']), 2],
    ]);
    const dashboard = await catalog<KoreaderCatalogDashboardResponse>('/dashboard');
    expect(dashboard.browseCounts.collections).toBe(section.items.length);
  });

  it('offers only books in those collections in every list', async () => {
    expect(sorted((await catalog<BooksPage>('/books?size=100')).items)).toEqual(ids(...SHOWN));
    expect(sorted((await catalog<BooksPage>(`/books?size=100&q=${TOKEN}`)).items)).toEqual(ids(...SHOWN));
    expect(sorted((await catalog<KoreaderCatalogManifestPage>('/manifest?size=100')).items)).toEqual(ids(...SHOWN));
    expect(sorted((await catalog<KoreaderCatalogDiscoverResponse>('/dashboard/discover')).discover)).toEqual(ids(...SHOWN));
    const recent = await catalog<KoreaderCatalogDashboardSectionResponse>('/dashboard/sections/recently-added');
    expect(sorted(recent.section.books)).toEqual(ids(...SHOWN));
    const [scope] = (await catalog<KoreaderCatalogSectionResponse>('/sections/smart-scopes')).items.filter((item) => item.title.startsWith(TOKEN));
    expect(sorted((await catalog<BooksPage>(`/books?size=100&smartScopeId=${scope!.id}`)).items)).toEqual(ids(...SHOWN));
    expect((await catalog<KoreaderCatalogSectionResponse>('/sections/authors?size=60')).total).toBe(SHOWN.length);

    const dashboard = await catalog<KoreaderCatalogDashboardResponse>('/dashboard');
    expect(dashboard.totalBooks).toBe(SHOWN.length);
    expect(dashboard.continueReading.map((item) => item.id)).toEqual(ids('mine'));
    expect(dashboard.browseCounts).toEqual(expect.objectContaining({ inProgress: 1, authors: SHOWN.length, series: 1 }));
  });

  it('keeps series rows to books in collections', async () => {
    const upNext = await catalog<KoreaderCatalogDashboardSectionResponse>('/dashboard/sections/up-next-in-series');
    expect(upNext.section.books.map((book) => book.id)).toEqual(ids('series-2'));
    const detail = await catalog<KoreaderCatalogBookDetail>(`/books/${books['series-1']}`);
    expect(detail.seriesMembers?.map((member) => member.id)).toEqual(ids('series-1', 'series-2'));
  });

  it('still names the books a device already holds', async () => {
    const page = await catalog<BooksPage>(`/books?ids=${books['mine']},${books['in-no-collection']},${books['in-closed-library']}`);
    expect(sorted(page.items)).toEqual(ids('mine', 'in-no-collection'));
  });
});
