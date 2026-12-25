import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { LibraryBookMatches } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  type AuthorizationMatrixE2EContext,
} from './e2e/authorization-matrix/authorization-matrix-harness';

describe('collections that start with chosen books (e2e)', { timeout: 120_000 }, () => {
  let ctx: AuthorizationMatrixE2EContext;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
  }, 60_000);
  afterAll(async () => {
    if (ctx) await closeAuthorizationMatrixE2EContext(ctx);
  });

  const post = (url: string, payload: object, token = ctx.adminToken) =>
    ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: authHeader(token), payload });

  it('creates the author once by name, whatever its case, and leaves none behind when the collection fails', async () => {
    const { libraryId } = await createLibraryWithFolder(ctx, { mode: 'book_per_folder' });
    const name = `New Author ${randomUUID()}`;
    const collection = { icon: 'user', libraryId, type: 'author' };
    const first = await post('/collections', { ...collection, name, sourceName: name });
    expect(first.statusCode).toBe(201);
    const { authorId } = first.json<{ authorId: number }>();
    expect(authorId).toBeGreaterThan(0);

    const second = await post('/collections', { ...collection, name: `${name} again`, sourceName: name.toUpperCase() });
    expect(second.json()).toMatchObject({ authorId });

    const orphan = `Orphan ${randomUUID()}`;
    expect((await post('/collections', { ...collection, name, sourceName: orphan })).statusCode).toBe(409);
    expect(await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, orphan))).toEqual([]);
    expect((await post('/collections', { ...collection, name: 'No source' })).statusCode).toBe(400);
  });

  it('matches books against the library, then adds a similar one as its own book', async () => {
    const { libraryId } = await createLibraryWithFolder(ctx, { mode: 'book_per_folder' });
    const seriesName = `New Series ${randomUUID()}`;
    const authors = [`Series Author ${randomUUID()}`];
    const created = await post('/collections', { name: seriesName, icon: 'library', libraryId, type: 'series', sourceName: seriesName });
    expect(created.statusCode).toBe(201);
    const { id, seriesId } = created.json<{ id: number; seriesId: number }>();
    const item = (title: string, position: string, isbn: string) => ({
      libraryId,
      title,
      authors,
      series: { name: seriesName.toUpperCase(), position },
      isbns: [isbn],
      separateBook: true,
    });
    const items = [item('The Way of Kings', '1', '9780765326355'), item('The Way of Kings Prime', '2', '9781938570360')];
    const match = async () => (await post('/collections/match-books', { libraryId, items })).json<LibraryBookMatches[]>();
    expect(await match()).toEqual([{ matches: [] }, { matches: [] }]);

    const add = () => post(`/collections/${id}/discover-books`, { libraryId, seriesId, items });
    expect((await add()).json()).toMatchObject({ added: 2, unresolvedItems: [] });
    expect((await add()).json()).toMatchObject({ added: 0, unresolvedItems: [], alreadyInCollection: 2 });

    const [first] = await match();
    expect(first!.matches[0]).toMatchObject({ title: 'The Way of Kings', confirmed: true, hasFiles: false });
    const memberships = await ctx.db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, id));
    expect(memberships).toHaveLength(2);

    const outsider = await createUserAndLogin(ctx);
    expect((await post('/collections/match-books', { libraryId, items }, outsider.accessToken)).statusCode).toBe(403);
  });
});
