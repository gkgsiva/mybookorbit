import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Permission } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  grantLibraryAccess,
  type AuthorizationMatrixE2EContext,
} from './e2e/authorization-matrix/authorization-matrix-harness';

describe('metadata-only library (e2e)', { timeout: 120_000 }, () => {
  let ctx: AuthorizationMatrixE2EContext;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
  }, 60_000);

  afterAll(async () => {
    if (ctx) await closeAuthorizationMatrixE2EContext(ctx);
  });

  const post = (url: string, payload: object, token = ctx.adminToken) =>
    ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: authHeader(token), payload });
  const addBook = (payload: object, token?: string) => post('/books/metadata-only', payload, token);
  const metadataOf = async (bookId: number) => (await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, bookId)))[0]!;
  const booksIn = (libraryId: number) => ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, libraryId));

  it('deletes a library and leaves its collections with their owners, waiting for another library', async () => {
    const library = await createLibraryWithFolder(ctx);
    const other = await createLibraryWithFolder(ctx);
    const authorName = `Deleted Library Author ${randomUUID()}`;
    const book = (await addBook({ libraryId: library.libraryId, title: 'Going', authors: [authorName] })).json<{ bookId: number }>();
    const [author] = await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, authorName));
    const created = await post('/collections', {
      name: `Survivor ${randomUUID()}`,
      icon: 'user',
      libraryId: library.libraryId,
      type: 'author',
      authorId: author!.id,
    });
    const collectionId = created.json<{ id: number }>().id;
    expect((await post(`/collections/${collectionId}/books`, { bookIds: [book.bookId] })).statusCode).toBe(201);
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/collections/${collectionId}/following`,
      headers: authHeader(ctx.adminToken),
      payload: { followingEnabled: true, autoAddEnabled: true },
    });

    const deleted = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/libraries/${library.libraryId}`, headers: authHeader(ctx.adminToken) });

    expect(deleted.statusCode).toBeLessThan(300);
    expect(await booksIn(library.libraryId)).toEqual([]);
    const [hierarchy] = await ctx.db.select().from(schema.collectionHierarchy).where(eq(schema.collectionHierarchy.collectionId, collectionId));
    expect(hierarchy).toMatchObject({
      libraryId: null,
      legacyAssignmentRequired: true,
      followingEnabled: false,
      autoAddEnabled: false,
      nextDiscoveryAt: null,
    });
    const reassigned = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/collections/${collectionId}/library-assignment`,
      headers: authHeader(ctx.adminToken),
      payload: { libraryId: other.libraryId, confirmRemoveIncompatible: false },
    });
    expect(reassigned.statusCode).toBe(200);
  });

  it('stores provider ids where the rest of BookOrbit reads them and matches books already holding one', async () => {
    const library = await createLibraryWithFolder(ctx);
    const goodreadsId = String(Date.now());
    const added = await addBook({
      libraryId: library.libraryId,
      title: `Provider ids ${randomUUID()}`,
      authors: ['Id Author'],
      providerIdentifiers: { goodreads: goodreadsId, audnexus: 'B00TESTASN', 'my-provider': 'ext-1', amazon: 'x'.repeat(21) },
    });
    expect(added.statusCode).toBe(201);
    const { bookId } = added.json<{ bookId: number }>();
    expect(await metadataOf(bookId)).toMatchObject({ goodreadsId, audibleId: 'B00TESTASN', amazonId: null });
    const external = await ctx.db.select().from(schema.bookProviderIds).where(eq(schema.bookProviderIds.bookId, bookId));
    expect(external.map(({ provider, externalId }) => [provider, externalId])).toEqual([['my-provider', 'ext-1']]);

    const hardcoverId = `hc-${randomUUID()}`;
    const [scanned] = await ctx.db.insert(schema.books).values({ libraryId: library.libraryId, status: 'present' }).returning();
    const title = `Observatory ${randomUUID()}`;
    await ctx.db.insert(schema.bookMetadata).values({ bookId: scanned!.id, title, hardcoverId });

    const reused = await addBook({ libraryId: library.libraryId, title, authors: ['Id Author'], providerIdentifiers: { hardcover: hardcoverId } });
    expect(reused.json()).toEqual({ bookId: scanned!.id, outcome: 'reused' });
    const conflicting = await addBook({ libraryId: library.libraryId, title, authors: ['Id Author'], providerIdentifiers: { hardcover: 'another' } });
    expect(conflicting.statusCode).toBe(409);
    expect(conflicting.json()).toMatchObject({ message: expect.anything() });

    const retitled = await addBook({
      libraryId: library.libraryId,
      title: 'Nothing alike whatsoever',
      authors: ['Id Author'],
      providerIdentifiers: { hardcover: hardcoverId },
    });
    expect(retitled.statusCode).toBe(409);
    expect(await booksIn(library.libraryId)).toHaveLength(2);
  });

  it('adds provider results to author and series collections however the provider spells the source', async () => {
    const library = await createLibraryWithFolder(ctx);
    const suffix = randomUUID().slice(0, 8);
    const authorName = `J. K. Émile ${suffix}`;
    const seriesName = `The Stormlight ${suffix}`;
    await addBook({ libraryId: library.libraryId, title: `Anchor ${suffix}`, authors: [authorName], series: { name: seriesName, position: '1' } });
    const [author] = await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, authorName));
    const [series] = await ctx.db.select().from(schema.bookSeries).where(eq(schema.bookSeries.name, seriesName));
    expect(series!.normalizedName).toBe(seriesName.toLowerCase());
    const collection = async (payload: object) =>
      (await post('/collections', { name: `Source ${randomUUID()}`, icon: 'user', libraryId: library.libraryId, ...payload })).json<{ id: number }>()
        .id;
    const authorCollection = await collection({ type: 'author', authorId: author!.id });
    const seriesCollection = await collection({ type: 'series', seriesId: series!.id });
    const discover = (id: number, source: object, item: object) =>
      post(`/collections/${id}/discover-books`, { ...source, items: [{ libraryId: library.libraryId, ...item }] });

    const byAuthor = await discover(authorCollection, { authorId: author!.id }, { title: `Second ${suffix}`, authors: [`j.k. emile ${suffix}`] });
    expect(byAuthor.json()).toMatchObject({ added: 1, ambiguous: 0 });
    const bySeries = await discover(
      seriesCollection,
      { seriesId: series!.id },
      { title: `Third ${suffix}`, authors: ['Else'], series: { name: seriesName.toUpperCase(), position: '3' } },
    );
    expect(bySeries.json()).toMatchObject({ added: 1, ambiguous: 0 });
    const stranger = await discover(authorCollection, { authorId: author!.id }, { title: `Fourth ${suffix}`, authors: [`Emile ${suffix}`] });
    expect(stranger.statusCode).toBe(400);
    expect(await booksIn(library.libraryId)).toHaveLength(3);
  });

  it('neither names nor duplicates a book the requester may not see', async () => {
    const library = await createLibraryWithFolder(ctx);
    const user = await createUserAndLogin(ctx, { permissions: [Permission.LibraryEditMetadata] });
    await grantLibraryAccess(ctx, user.userId, library.libraryId, 'editor');
    const [tag] = await ctx.db
      .insert(schema.tags)
      .values({ name: `hidden-${randomUUID()}` })
      .returning();
    await ctx.db.insert(schema.userContentFilterTags).values({ userId: user.userId, filterType: 'exclude', tagId: tag!.id });
    const title = `Concealed ${randomUUID()}`;
    const item = { libraryId: library.libraryId, title, authors: ['Hidden Author'], isbns: ['9780306406157'] };
    const { bookId } = (await addBook(item)).json<{ bookId: number }>();
    await ctx.db.insert(schema.bookTags).values({ bookId, tagId: tag!.id });

    const direct = await addBook(item, user.accessToken);
    expect(direct.statusCode).toBe(409);
    expect(direct.json()).toMatchObject({ errorCode: 'METADATA_ONLY_BOOK_UNAVAILABLE', message: 'This book cannot be added to this library' });
    expect(direct.json()).not.toHaveProperty('errorMeta');
    const confirmed = await addBook({ ...item, confirmedBookId: bookId }, user.accessToken);
    expect(confirmed.statusCode).toBe(409);

    const collection = await post(
      '/collections',
      { name: `Mine ${randomUUID()}`, icon: 'user', libraryId: library.libraryId, type: 'custom' },
      user.accessToken,
    );
    const collectionId = collection.json<{ id: number }>().id;
    const batch = await post(`/collections/${collectionId}/discover-books`, { items: [item] }, user.accessToken);
    expect(batch.json()).toMatchObject({ added: 0, reused: 0, ambiguous: 0, failed: 1, bookIds: [] });
    const byId = await post(`/collections/${collectionId}/discover-books`, { bookIds: [bookId] }, user.accessToken);
    expect(byId.statusCode).toBe(400);
    expect(await booksIn(library.libraryId)).toHaveLength(1);

    const asAdmin = await addBook(item);
    expect(asAdmin.json()).toEqual({ bookId, outcome: 'reused' });
  });
});
