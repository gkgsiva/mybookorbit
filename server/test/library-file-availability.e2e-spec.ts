import { randomUUID } from 'node:crypto';

import { and, eq, exists, notExists, sql } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  grantLibraryAccess,
  type AuthorizationMatrixE2EContext,
  type TestUserSession,
} from './e2e/authorization-matrix/authorization-matrix-harness';

describe('Library file availability statistics (e2e)', { timeout: 60_000 }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let viewer!: TestUserSession;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    viewer = await createUserAndLogin(ctx);
  });

  afterAll(async () => {
    if (ctx) await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('counts unique books by availability and enforces library access', async () => {
    const library = await createLibraryWithFolder(ctx, { name: `file-availability-${randomUUID()}` });
    const emptyLibrary = await createLibraryWithFolder(ctx, { name: `empty-file-availability-${randomUUID()}` });
    const inaccessibleLibrary = await createLibraryWithFolder(ctx, { name: `inaccessible-file-availability-${randomUUID()}` });
    await grantLibraryAccess(ctx, viewer.userId, library.libraryId, 'viewer');
    await grantLibraryAccess(ctx, viewer.userId, emptyLibrary.libraryId, 'viewer');

    const [metadataOnly, fileBacked, missing] = await ctx.db
      .insert(schema.books)
      .values([
        {
          libraryId: library.libraryId,
          libraryFolderId: library.libraryFolderId,
          folderPath: `metadata-only-${randomUUID()}`,
          status: 'present',
        },
        {
          libraryId: library.libraryId,
          libraryFolderId: library.libraryFolderId,
          folderPath: `file-backed-${randomUUID()}`,
          status: 'present',
        },
        {
          libraryId: library.libraryId,
          libraryFolderId: library.libraryFolderId,
          folderPath: `missing-${randomUUID()}`,
          status: 'missing',
        },
      ])
      .returning({ id: schema.books.id });

    const [primaryFile, secondaryFile, missingFile] = await ctx.db
      .insert(schema.bookFiles)
      .values([
        {
          bookId: fileBacked.id,
          libraryFolderId: library.libraryFolderId,
          absolutePath: `${library.folderPath}/file-backed.epub`,
          ino: 810_001n,
          sizeBytes: 120,
          format: 'epub',
          role: 'content',
        },
        {
          bookId: fileBacked.id,
          libraryFolderId: library.libraryFolderId,
          absolutePath: `${library.folderPath}/file-backed.pdf`,
          ino: 810_002n,
          sizeBytes: 80,
          format: 'pdf',
          role: 'content',
        },
        {
          bookId: missing.id,
          libraryFolderId: library.libraryFolderId,
          absolutePath: `${library.folderPath}/missing.epub`,
          ino: 810_003n,
          sizeBytes: 60,
          format: 'epub',
          role: 'content',
        },
      ])
      .returning({ id: schema.bookFiles.id });
    await ctx.db.update(schema.books).set({ primaryFileId: primaryFile.id }).where(eq(schema.books.id, fileBacked.id));
    await ctx.db.update(schema.books).set({ primaryFileId: missingFile.id }).where(eq(schema.books.id, missing.id));

    const [firstCollection, secondCollection] = await ctx.db
      .insert(schema.collections)
      .values([
        { userId: viewer.userId, name: `Availability A ${randomUUID()}` },
        { userId: viewer.userId, name: `Availability B ${randomUUID()}` },
      ])
      .returning({ id: schema.collections.id });
    await ctx.db.insert(schema.collectionBooks).values([
      { collectionId: firstCollection.id, bookId: metadataOnly.id },
      { collectionId: secondCollection.id, bookId: metadataOnly.id },
      { collectionId: firstCollection.id, bookId: fileBacked.id },
    ]);

    const databaseCountsQuery = ctx.db
      .select({
        totalBooks: sql<number>`count(*) filter (where ${schema.books.status} = 'present')::int`,
        totalKnownBooks: sql<number>`count(*) filter (where ${schema.books.status} <> 'processing')::int`,
        booksWithFiles: sql<number>`count(*) filter (where ${schema.books.status} = 'present' and ${exists(
          ctx.db.select({ id: schema.bookFiles.id }).from(schema.bookFiles).where(eq(schema.bookFiles.bookId, schema.books.id)),
        )})::int`,
        metadataOnlyBooks: sql<number>`count(*) filter (where ${schema.books.status} = 'present' and ${notExists(
          ctx.db.select({ id: schema.bookFiles.id }).from(schema.bookFiles).where(eq(schema.bookFiles.bookId, schema.books.id)),
        )})::int`,
        missingPhysicalFileBooks: sql<number>`count(*) filter (where ${schema.books.status} = 'missing')::int`,
      })
      .from(schema.books)
      .where(eq(schema.books.libraryId, library.libraryId));
    const [databaseCounts] = await databaseCountsQuery;
    expect(databaseCountsQuery.toSQL().sql).toContain('"book_files"."book_id" = "books"."id"');
    expect(databaseCounts).toEqual(
      {
        totalBooks: 2,
        totalKnownBooks: 3,
        booksWithFiles: 1,
        metadataOnlyBooks: 1,
        missingPhysicalFileBooks: 1,
      },
      databaseCountsQuery.toSQL().sql,
    );

    const response = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/libraries/${library.libraryId}/stats`,
      headers: authHeader(viewer.accessToken),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      totalBooks: 2,
      totalKnownBooks: 3,
      booksWithFiles: 1,
      metadataOnlyBooks: 1,
      missingPhysicalFileBooks: 1,
      totalSizeBytes: 200,
    });

    const emptyResponse = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/libraries/${emptyLibrary.libraryId}/stats`,
      headers: authHeader(viewer.accessToken),
    });
    expect(emptyResponse.statusCode).toBe(200);
    expect(emptyResponse.json()).toMatchObject({
      totalBooks: 0,
      totalKnownBooks: 0,
      booksWithFiles: 0,
      metadataOnlyBooks: 0,
      missingPhysicalFileBooks: 0,
      totalSizeBytes: 0,
    });

    const inaccessibleResponse = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/libraries/${inaccessibleLibrary.libraryId}/stats`,
      headers: authHeader(viewer.accessToken),
    });
    expect(inaccessibleResponse.statusCode).toBe(403);

    const fileCount = await ctx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.bookFiles)
      .innerJoin(schema.books, eq(schema.bookFiles.bookId, schema.books.id))
      .where(and(eq(schema.books.libraryId, library.libraryId), eq(schema.books.id, fileBacked.id)));
    expect(fileCount[0]?.count).toBe(2);
    expect(secondaryFile.id).not.toBe(primaryFile.id);
  });
});
