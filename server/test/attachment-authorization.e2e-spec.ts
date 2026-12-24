import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Permission } from '@bookorbit/types';
import { eq } from 'drizzle-orm';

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
import { createEpubFixture } from './e2e/metadata-write/metadata-write-fixture-builder';

describe('existing-book upload authorization (e2e)', { timeout: 120_000 }, () => {
  let ctx: AuthorizationMatrixE2EContext;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
  }, 60_000);

  afterAll(async () => {
    if (ctx) await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('requires global upload permission and library access before staging a file', async () => {
    const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder' });
    const createBook = async () => {
      const response = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/books/metadata-only',
        headers: authHeader(ctx.adminToken),
        payload: { libraryId: library.libraryId, title: `Authorization ${randomUUID()}`, authors: ['Fixture Author'] },
      });
      expect(response.statusCode).toBe(201);
      return response.json<{ bookId: number }>().bookId;
    };
    const owner = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    const editor = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    const viewer = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    const noPermission = await createUserAndLogin(ctx);
    const noAccess = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    await grantLibraryAccess(ctx, owner.userId, library.libraryId, 'owner');
    await grantLibraryAccess(ctx, editor.userId, library.libraryId, 'editor');
    await grantLibraryAccess(ctx, viewer.userId, library.libraryId, 'viewer');
    await grantLibraryAccess(ctx, noPermission.userId, library.libraryId, 'owner');
    const target = await createBook();
    const before = await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, target));
    const tempDirectory = join(tmpdir(), 'bookorbit-upload-temp', String(process.pid));
    const beforeTemp = await readdir(tempDirectory);
    const upload = async (token: string, bookId: number) => {
      const title = `Uploaded ${randomUUID()}`;
      const path = await createEpubFixture(ctx.fixture.booksPath, `${randomUUID()}.epub`, { title });
      const bytes = await readFile(path);
      const boundary = `test-${randomUUID()}`;
      return ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/${bookId}/files`,
        headers: { ...authHeader(token), 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${title}.epub"\r\nContent-Type: application/epub+zip\r\n\r\n`,
          ),
          bytes,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
    };

    expect((await upload(noPermission.accessToken, target)).statusCode).toBe(403);
    expect((await upload(noAccess.accessToken, target)).statusCode).toBe(403);
    expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, target))).toEqual([]);
    expect(await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, target))).toEqual(before);
    expect(await ctx.db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.bookId, target))).toEqual([]);
    expect(await readdir(tempDirectory)).toEqual(beforeTemp);

    for (const user of [owner, editor, viewer]) {
      const bookId = await createBook();
      const response = await upload(user.accessToken, bookId);
      expect(response.statusCode).toBe(201);
      expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, bookId))).toHaveLength(1);
    }
  });
});
