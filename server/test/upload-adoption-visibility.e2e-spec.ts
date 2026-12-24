import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Permission } from '@bookorbit/types';
import { eq } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import { UploadStorageService } from '../src/modules/upload/upload-storage.service';
import { BookService } from '../src/modules/book/book.service';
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

describe('content-filtered upload adoption (e2e)', { timeout: 120_000 }, () => {
  let ctx: AuthorizationMatrixE2EContext;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
  }, 60_000);

  afterAll(async () => {
    if (ctx) await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('filters candidates before limits and prevents hidden book selection and attachment', async () => {
    const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder' });
    const user = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    await grantLibraryAccess(ctx, user.userId, library.libraryId, 'viewer');
    const [tag] = await ctx.db
      .insert(schema.tags)
      .values({ name: `hidden-${randomUUID()}` })
      .returning();
    await ctx.db.insert(schema.userContentFilterTags).values({ userId: user.userId, filterType: 'exclude', tagId: tag!.id });
    const title = `Visibility ${randomUUID()}`;
    const rows = await ctx.db
      .insert(schema.books)
      .values(Array.from({ length: 102 }, () => ({ libraryId: library.libraryId })))
      .returning({ id: schema.books.id });
    const hidden = rows.slice(0, 101);
    const visibleId = rows[101]!.id;
    await ctx.db.insert(schema.bookMetadata).values(rows.map(({ id }) => ({ bookId: id, title })));
    await ctx.db
      .update(schema.bookMetadata)
      .set({ title: `Linked edition ${randomUUID()}` })
      .where(eq(schema.bookMetadata.bookId, hidden[0]!.id));
    await ctx.db.insert(schema.bookTags).values(hidden.map(({ id }) => ({ bookId: id, tagId: tag!.id })));
    const [group] = await ctx.db.insert(schema.bookLinkGroups).values({}).returning();
    await ctx.db.insert(schema.bookLinks).values([
      { bookId: visibleId, groupId: group!.id },
      { bookId: hidden[0]!.id, groupId: group!.id },
    ]);

    const path = await createEpubFixture(ctx.fixture.booksPath, `${randomUUID()}.epub`, { title });
    const bytes = await readFile(path);
    const createSession = (target: object) =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: authHeader(user.accessToken),
        payload: { filename: 'book.epub', sizeBytes: bytes.length, idempotencyKey: randomUUID(), target },
      });

    const hiddenSession = await createSession({ kind: 'existing_book', bookId: hidden[0]!.id });
    expect(hiddenSession.statusCode).toBe(404);
    const session = await createSession({ kind: 'library', libraryId: library.libraryId });
    expect(session.statusCode).toBe(201);
    const sessionId = session.json<{ id: string }>().id;
    const boundary = `test-${randomUUID()}`;
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="chunk"; filename="book.epub"\r\nContent-Type: application/epub+zip\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const headers = { ...authHeader(user.accessToken), 'content-type': `multipart/form-data; boundary=${boundary}` };
    const chunk = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${sessionId}/chunks`,
      headers: { ...headers, 'upload-offset': '0' },
      payload: body,
    });
    expect(chunk.statusCode).toBe(201);

    const preview = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/uploads/${sessionId}/adoption-candidates`,
      headers: authHeader(user.accessToken),
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json<{ candidates: Array<{ bookId: number }> }>().candidates.map(({ bookId }) => bookId)).toEqual([visibleId]);
    const select = (bookId: number) =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/v1/uploads/${sessionId}/adoption`,
        headers: authHeader(user.accessToken),
        payload: { bookId },
      });
    expect((await select(hidden[0]!.id)).statusCode).toBe(400);
    expect((await select(visibleId)).statusCode).toBe(201);

    const direct = await ctx.app.inject({ method: 'POST', url: `/api/v1/books/${hidden[0]!.id}/files`, headers, payload: body });
    expect(direct.statusCode).toBe(404);
    await ctx.db.insert(schema.bookTags).values({ bookId: visibleId, tagId: tag!.id });
    const complete = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${sessionId}/complete`,
      headers: authHeader(user.accessToken),
    });
    expect(complete.statusCode).toBe(404);
    expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, visibleId))).toEqual([]);
    expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, hidden[0]!.id))).toEqual([]);
  });

  it('rejects folder joins to hidden books, including visibility changes after the initial check', async () => {
    const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder' });
    await ctx.db.update(schema.libraries).set({ fileNamingPattern: '{title}/{originalFilename}' }).where(eq(schema.libraries.id, library.libraryId));
    const user = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    await grantLibraryAccess(ctx, user.userId, library.libraryId, 'viewer');
    const [tag] = await ctx.db
      .insert(schema.tags)
      .values({ name: `hidden-${randomUUID()}` })
      .returning();
    await ctx.db.insert(schema.userContentFilterTags).values({ userId: user.userId, filterType: 'exclude', tagId: tag!.id });
    const title = `Folder ${randomUUID()}`;
    const folderPath = join(library.folderPath, title);
    await mkdir(folderPath);
    const [book] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: library.libraryId, libraryFolderId: library.libraryFolderId, folderPath, status: 'present' })
      .returning();
    await ctx.db.insert(schema.bookMetadata).values({ bookId: book!.id, title });
    await ctx.db.insert(schema.bookTags).values({ bookId: book!.id, tagId: tag!.id });
    const path = await createEpubFixture(ctx.fixture.booksPath, `${randomUUID()}.epub`, { title });
    const bytes = await readFile(path);
    const upload = (filename: string) => {
      const boundary = `test-${randomUUID()}`;
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/epub+zip\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return ctx.app.inject({
        method: 'POST',
        url: `/api/v1/libraries/${library.libraryId}/upload`,
        headers: { ...authHeader(user.accessToken), 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: body,
      });
    };

    const hidden = await upload('hidden.epub');
    expect(hidden.statusCode).toBe(404);
    expect(hidden.body).not.toContain(`Book ${book!.id}`);
    await expect(access(join(folderPath, 'hidden.epub'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, book!.id))).toEqual([]);

    await ctx.db.delete(schema.bookTags).where(eq(schema.bookTags.bookId, book!.id));
    const visible = await upload('visible.epub');
    expect(visible.statusCode).toBe(201);
    expect(visible.json<{ bookId: number }>().bookId).toBe(book!.id);
    const files = await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, book!.id));
    expect(files).toHaveLength(1);

    const bookService = ctx.app.get(BookService);
    const verify = bookService.verifyBookAccess.bind(bookService);
    const spy = vi.spyOn(bookService, 'verifyBookAccess').mockImplementationOnce(async (...args) => {
      await verify(...args);
      await ctx.db.insert(schema.bookTags).values({ bookId: book!.id, tagId: tag!.id });
    });
    try {
      const changed = await upload('changed.epub');
      expect(changed.statusCode).toBe(404);
      expect(changed.body).not.toContain(`Book ${book!.id}`);
    } finally {
      spy.mockRestore();
    }
    await expect(access(join(folderPath, 'changed.epub'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, book!.id))).toEqual(files);
  });

  it.each(['file-backed', 'metadata-only'] as const)('refuses a %s book hidden between the last check and the commit', async (kind) => {
    const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder' });
    await ctx.db.update(schema.libraries).set({ fileNamingPattern: '{title}/{originalFilename}' }).where(eq(schema.libraries.id, library.libraryId));
    const user = await createUserAndLogin(ctx, { permissions: [Permission.LibraryUpload] });
    await grantLibraryAccess(ctx, user.userId, library.libraryId, 'viewer');
    const [tag] = await ctx.db
      .insert(schema.tags)
      .values({ name: `hidden-${randomUUID()}` })
      .returning();
    await ctx.db.insert(schema.userContentFilterTags).values({ userId: user.userId, filterType: 'exclude', tagId: tag!.id });
    const title = `Race ${randomUUID()}`;
    const folderPath = join(library.folderPath, title);
    if (kind === 'file-backed') await mkdir(folderPath);
    const location = kind === 'file-backed' ? { libraryFolderId: library.libraryFolderId, folderPath } : {};
    const [book] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: library.libraryId, status: 'present', ...location })
      .returning();
    await ctx.db.insert(schema.bookMetadata).values({ bookId: book!.id, title });
    const bytes = await readFile(await createEpubFixture(ctx.fixture.booksPath, `${randomUUID()}.epub`, { title }));
    const boundary = `test-${randomUUID()}`;

    const storage = ctx.app.get(UploadStorageService);
    const move = storage.moveToPath.bind(storage);
    let movedTo = '';
    const spy = vi.spyOn(storage, 'moveToPath').mockImplementationOnce(async (from, to) => {
      await move(from, to);
      movedTo = to;
      await ctx.db.insert(schema.bookTags).values({ bookId: book!.id, tagId: tag!.id });
    });
    try {
      const response = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/books/${book!.id}/files`,
        headers: { ...authHeader(user.accessToken), 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="race.epub"\r\nContent-Type: application/epub+zip\r\n\r\n`,
          ),
          bytes,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
      expect(response.statusCode).toBe(404);
    } finally {
      spy.mockRestore();
    }

    expect(movedTo).not.toBe('');
    await expect(access(movedTo)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await ctx.db.select().from(schema.bookFiles).where(eq(schema.bookFiles.bookId, book!.id))).toEqual([]);
    const [after] = await ctx.db.select().from(schema.books).where(eq(schema.books.id, book!.id));
    expect(after!.folderPath).toBe(kind === 'file-backed' ? folderPath : null);
  });
});
