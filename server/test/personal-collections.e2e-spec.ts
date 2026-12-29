import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { COLLECTION_ERROR_CODES, PERSONAL_COLLECTIONS_PER_LIBRARY, PERSONAL_COLLECTION_MAX_BOOKS, type Collection } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  grantLibraryAccess,
  type AuthorizationMatrixE2EContext,
  type CreatedLibrary,
} from './e2e/authorization-matrix/authorization-matrix-harness';

describe('collections of people who only read a library (e2e)', { timeout: 120_000 }, () => {
  let ctx: AuthorizationMatrixE2EContext;
  let library: CreatedLibrary;
  let reader: Awaited<ReturnType<typeof createUserAndLogin>>;
  let ino = 900_000;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    library = await createLibraryWithFolder(ctx);
  }, 60_000);
  beforeEach(async () => {
    reader = await createUserAndLogin(ctx);
    await grantLibraryAccess(ctx, reader.userId, library.libraryId, 'viewer');
  });
  afterAll(async () => {
    if (ctx) await closeAuthorizationMatrixE2EContext(ctx);
  });

  const request = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object, token = reader.accessToken) =>
    ctx.app.inject({ method, url: `/api/v1/collections${url}`, headers: authHeader(token), ...(payload ? { payload } : {}) });

  async function createCollection(name = 'Mine') {
    const response = await request('POST', '', { name, icon: 'user', libraryId: library.libraryId });
    expect(response.statusCode).toBe(201);
    return response.json<Collection>();
  }

  async function createBooks(count: number, options: { withFile: boolean; target?: CreatedLibrary; status?: string }) {
    const target = options.target ?? library;
    const slugs = Array.from({ length: count }, () => randomUUID());
    const rows = await ctx.db
      .insert(schema.books)
      .values(
        slugs.map((slug) => ({
          libraryId: target.libraryId,
          libraryFolderId: target.libraryFolderId,
          folderPath: slug,
          status: options.status ?? 'present',
        })),
      )
      .returning({ id: schema.books.id });
    await ctx.db.insert(schema.bookMetadata).values(rows.map(({ id }) => ({ bookId: id, title: `Book ${id}` })));
    if (options.withFile) {
      await ctx.db.insert(schema.bookFiles).values(
        rows.map(({ id }, index) => ({
          bookId: id,
          libraryFolderId: target.libraryFolderId,
          absolutePath: `${target.folderPath}/${slugs[index]}.epub`,
          relPath: `${slugs[index]}.epub`,
          ino: BigInt((ino += 1)),
          sizeBytes: 10,
          format: 'epub' as const,
          role: 'content' as const,
        })),
      );
    }
    return rows.map(({ id }) => id);
  }

  async function memberIds(collectionId: number) {
    const rows = await ctx.db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, collectionId));
    return rows.map((row) => row.bookId).sort((left, right) => left - right);
  }

  it('makes, fills, renames and deletes a collection nobody else sees', async () => {
    const collection = await createCollection();
    const [withFile, other] = await createBooks(2, { withFile: true });
    const [withoutFile] = await createBooks(1, { withFile: false });
    const [missing] = await createBooks(1, { withFile: true, status: 'missing' });

    const added = await request('POST', `/${collection.id}/books`, { bookIds: [withFile, other, withoutFile, missing] });
    expect(added.statusCode).toBe(201);
    expect(added.json()).toMatchObject({ bookCount: 2, skippedBookCount: 2 });
    expect(await memberIds(collection.id)).toEqual([withFile, other]);

    const refused = await request('POST', `/${collection.id}/books`, { bookIds: [withoutFile] });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ errorCode: COLLECTION_ERROR_CODES.booksWithoutFiles });

    expect((await request('DELETE', `/${collection.id}/books`, { bookIds: [other] })).statusCode).toBe(200);
    expect(await memberIds(collection.id)).toEqual([withFile]);
    expect((await request('PATCH', `/${collection.id}`, { name: 'Renamed', isPublic: false })).json()).toMatchObject({ name: 'Renamed' });
    expect((await request('GET', `/${collection.id}/library-assignment`)).statusCode).toBe(200);

    const neighbour = await createUserAndLogin(ctx);
    await grantLibraryAccess(ctx, neighbour.userId, library.libraryId, 'viewer');
    expect((await request('GET', `/${collection.id}`, undefined, neighbour.accessToken)).statusCode).toBe(403);
    const visible = (await request('GET', '', undefined, neighbour.accessToken)).json<Collection[]>();
    expect(visible.some(({ id }) => id === collection.id)).toBe(false);
    expect((await request('DELETE', `/${collection.id}`, undefined, neighbour.accessToken)).statusCode).toBe(403);

    expect((await request('DELETE', `/${collection.id}`)).statusCode).toBe(204);
  });

  it('keeps sharing, author and series collections, and new book records for editors', async () => {
    const base = { name: 'Not mine', icon: 'user', libraryId: library.libraryId };
    expect((await request('POST', '', { ...base, isPublic: true })).statusCode).toBe(403);
    expect((await request('POST', '', { ...base, type: 'author', sourceName: 'Somebody' })).statusCode).toBe(403);
    const collection = await createCollection();
    expect((await request('PATCH', `/${collection.id}`, { isPublic: true })).statusCode).toBe(403);
    const items = [{ libraryId: library.libraryId, title: 'New', authors: ['Somebody'] }];
    expect((await request('POST', `/${collection.id}/discover-books`, { libraryId: library.libraryId, items })).statusCode).toBe(403);

    const otherLibrary = await createLibraryWithFolder(ctx);
    expect((await request('POST', '', { ...base, libraryId: otherLibrary.libraryId })).statusCode).toBe(403);
    const [elsewhere] = await createBooks(1, { withFile: true, target: otherLibrary });
    expect((await request('POST', `/${collection.id}/books`, { bookIds: [elsewhere] })).statusCode).toBe(403);
    expect(await memberIds(collection.id)).toEqual([]);
  });

  it('holds to the number of collections and of books', async () => {
    for (let index = 0; index < PERSONAL_COLLECTIONS_PER_LIBRARY; index += 1) await createCollection(`Mine ${index}`);
    const refused = await request('POST', '', { name: 'One too many', icon: 'user', libraryId: library.libraryId });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ errorCode: COLLECTION_ERROR_CODES.collectionLimit });

    const [first] = (await request('GET', '')).json<Collection[]>().filter((collection) => collection.isOwner);
    const bookIds = await createBooks(PERSONAL_COLLECTION_MAX_BOOKS + 1, { withFile: true });
    const full = bookIds.slice(1);
    expect((await request('POST', `/${first!.id}/books`, { bookIds: full })).json()).toMatchObject({ bookCount: PERSONAL_COLLECTION_MAX_BOOKS });
    expect((await request('POST', `/${first!.id}/books`, { bookIds: full })).statusCode).toBe(201);
    const overflow = await request('POST', `/${first!.id}/books`, { bookIds: [bookIds[0]] });
    expect(overflow.statusCode).toBe(403);
    expect(overflow.json()).toMatchObject({ errorCode: COLLECTION_ERROR_CODES.bookLimit });
  });
});
