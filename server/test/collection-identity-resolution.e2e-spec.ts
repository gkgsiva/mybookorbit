import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { MetadataCandidate } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { AudibleDiscoveryService } from '../src/modules/metadata-fetch/audible-discovery.service';
import { MetadataOnlyBookService } from '../src/modules/book/metadata-only-book.service';
import { CollectionRepository } from '../src/modules/collection/collection.repository';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  type AuthorizationMatrixE2EContext,
} from './e2e/authorization-matrix/authorization-matrix-harness';

describe('discovery identity resolution (e2e)', { timeout: 120_000 }, () => {
  let ctx: AuthorizationMatrixE2EContext;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
  }, 60_000);
  afterAll(async () => {
    if (ctx) await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('holds possible duplicates and supports reuse, separate creation, and a new auto-add idempotently', async () => {
    const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder' });
    const authorName = `Resolution Author ${randomUUID()}`;
    const title = `The Emerald Observatory ${randomUUID()}`;
    const original = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/books/metadata-only',
      headers: authHeader(ctx.adminToken),
      payload: { libraryId: library.libraryId, title: `${title} Revised Edition`, authors: [authorName], description: 'Preserve this metadata.' },
    });
    expect(original.statusCode).toBe(201);
    const bookId = original.json<{ bookId: number }>().bookId;
    await ctx.db.update(schema.bookMetadata).set({ isbn10: '080442957x' }).where(eq(schema.bookMetadata.bookId, bookId));
    const isbnMatch = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/books/metadata-only',
      headers: authHeader(ctx.adminToken),
      payload: { libraryId: library.libraryId, title: 'A Completely Different Provider Title', authors: [authorName], isbns: ['0-8044-2957-X'] },
    });
    expect(isbnMatch.statusCode).toBe(409);
    const folderPath = join(library.folderPath, 'existing');
    await mkdir(folderPath);
    const filePath = join(folderPath, 'existing.epub');
    const fileBytes = Buffer.from('existing file contents');
    await writeFile(filePath, fileBytes);
    const info = await stat(filePath, { bigint: true });
    await ctx.db.update(schema.books).set({ libraryFolderId: library.libraryFolderId, folderPath }).where(eq(schema.books.id, bookId));
    const [existingFile] = await ctx.db
      .insert(schema.bookFiles)
      .values({
        bookId,
        libraryFolderId: library.libraryFolderId,
        absolutePath: filePath,
        ino: info.ino,
        sizeBytes: fileBytes.length,
        format: 'epub',
      })
      .returning({ id: schema.bookFiles.id });
    const [author] = await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, authorName));
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/collections',
      headers: authHeader(ctx.adminToken),
      payload: { name: `Resolution ${randomUUID()}`, icon: 'user', libraryId: library.libraryId, type: 'author', authorId: author!.id },
    });
    expect(created.statusCode).toBe(201);
    const collectionId = created.json<{ id: number }>().id;
    const following = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/collections/${collectionId}/following`,
      headers: authHeader(ctx.adminToken),
      payload: { followingEnabled: true, autoAddEnabled: true },
    });
    expect(following.statusCode).toBe(200);
    const candidate = (candidateTitle: string): MetadataCandidate => ({
      provider: 'audible',
      providerId: randomUUID(),
      title: candidateTitle,
      authors: [authorName],
    });
    const reuse = candidate(title);
    const separate = candidate(`${title} Revised`);
    const newBook = candidate('Zoological Atlases of Faraway Galaxies');
    let releases: MetadataCandidate[] = [reuse];
    const audible = ctx.app.get(AudibleDiscoveryService);
    const enabled = vi.spyOn(audible, 'enabledIn').mockReturnValue(true);
    const mock = vi.spyOn(audible, 'releases').mockImplementation(() => Promise.resolve(releases));
    const check = () =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/check`,
        headers: authHeader(ctx.adminToken),
      });
    const pending = async () =>
      (
        await ctx.app.inject({
          method: 'GET',
          url: `/api/v1/collections/${collectionId}/discoveries?status=pending`,
          headers: authHeader(ctx.adminToken),
        })
      ).json<{
        items: Array<{
          id: number;
          candidate: MetadataCandidate;
          existingBookIds: number[];
          existingBookStatus: string;
          existingBookMatches: Array<{ bookId: number; authors: string[]; hasFiles: boolean; reasons: string[] }>;
        }>;
      }>().items;
    const approve = (discoveryId: number, confirmation: object, token = ctx.adminToken) =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/approve`,
        headers: authHeader(token),
        payload: { discoveryIds: [discoveryId], confirmations: [{ discoveryId, ...confirmation }] },
      });
    try {
      const before = await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, bookId));
      expect((await check()).json()).toMatchObject({ discovered: 1, autoAdded: 0 });
      const [first] = await pending();
      expect(first).toMatchObject({ existingBookStatus: 'ambiguous', existingBookIds: [bookId] });
      expect(first!.existingBookMatches).toEqual([
        expect.objectContaining({ bookId, authors: [authorName], hasFiles: true, reasons: expect.arrayContaining(['similar-title', 'author']) }),
      ]);
      expect(await ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, library.libraryId))).toHaveLength(1);
      expect((await approve(first!.id, { bookId: bookId + 999999 })).statusCode).toBe(409);
      const otherLibrary = await createLibraryWithFolder(ctx, { mode: 'book_per_folder' });
      const otherBook = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/books/metadata-only',
        headers: authHeader(ctx.adminToken),
        payload: { libraryId: otherLibrary.libraryId, title, authors: [authorName] },
      });
      expect(otherBook.statusCode).toBe(201);
      expect((await approve(first!.id, { bookId: otherBook.json<{ bookId: number }>().bookId })).statusCode).toBe(409);
      expect((await pending())[0]!.existingBookIds).toEqual([bookId]);
      const outsider = await createUserAndLogin(ctx);
      await ctx.db
        .insert(schema.readingProgress)
        .values({ bookFileId: existingFile!.id, userId: outsider.userId, percentage: 37, cfi: 'epubcfi(/6/2)' });
      const progress = await ctx.db.select().from(schema.readingProgress).where(eq(schema.readingProgress.bookFileId, existingFile!.id));
      expect((await approve(first!.id, { bookId }, outsider.accessToken)).statusCode).toBe(403);
      const concurrent = await Promise.all([approve(first!.id, { bookId }), approve(first!.id, { bookId })]);
      expect(concurrent.map((response) => response.statusCode)).toContain(201);
      expect(concurrent.every((response) => response.statusCode === 201 || response.statusCode === 409)).toBe(true);
      expect((await approve(first!.id, { bookId })).json()).toEqual({ added: 1, pending: 0, failed: 0 });

      releases = [reuse, separate];
      expect((await check()).json()).toMatchObject({ discovered: 1, autoAdded: 0 });
      const [second] = await pending();
      expect(second).toMatchObject({ existingBookStatus: 'ambiguous', existingBookIds: [bookId] });
      expect((await approve(second!.id, { separateFromBookIds: [bookId + 999999] })).json()).toEqual({ added: 0, pending: 1, failed: 0 });
      expect(await ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, library.libraryId))).toHaveLength(1);
      expect((await approve(second!.id, { separateFromBookIds: [bookId] })).json()).toEqual({ added: 1, pending: 0, failed: 0 });
      const [resolved] = await ctx.db.select().from(schema.collectionDiscoveries).where(eq(schema.collectionDiscoveries.id, second!.id));
      expect(resolved).toMatchObject({ status: 'added', autoAdded: false });
      expect(resolved!.addedBookId).not.toBe(bookId);
      releases = [reuse, separate, newBook];
      expect((await check()).json()).toMatchObject({ discovered: 1, autoAdded: 1 });
      expect((await check()).json()).toMatchObject({ discovered: 0, autoAdded: 0 });
      expect(await ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, library.libraryId))).toHaveLength(3);
      expect(await ctx.db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, collectionId))).toHaveLength(3);
      expect(await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, bookId))).toEqual(before);
      expect(await ctx.db.select().from(schema.readingProgress).where(eq(schema.readingProgress.bookFileId, existingFile!.id))).toEqual(progress);
      expect(await readFile(filePath)).toEqual(fileBytes);

      const [distinctBook] = await ctx.db
        .select({ bookId: schema.bookMetadata.bookId })
        .from(schema.bookMetadata)
        .innerJoin(schema.books, eq(schema.books.id, schema.bookMetadata.bookId))
        .where(and(eq(schema.bookMetadata.title, newBook.title!), eq(schema.books.libraryId, library.libraryId)));
      const [linkGroup] = await ctx.db.insert(schema.bookLinkGroups).values({}).returning({ id: schema.bookLinkGroups.id });
      await ctx.db.insert(schema.bookLinks).values([
        { groupId: linkGroup!.id, bookId },
        { groupId: linkGroup!.id, bookId: distinctBook!.bookId },
        { groupId: linkGroup!.id, bookId: otherBook.json<{ bookId: number }>().bookId },
      ]);
      releases = [reuse, separate, newBook, candidate(`${title} Revised Edition`)];
      expect((await check()).json()).toMatchObject({ discovered: 1, autoAdded: 0 });
      const [linkedReview] = await pending();
      expect(linkedReview!.existingBookMatches).toEqual(
        expect.arrayContaining([expect.objectContaining({ bookId: distinctBook!.bookId, reasons: ['linked-edition'] })]),
      );
      expect(linkedReview!.existingBookIds).not.toContain(otherBook.json<{ bookId: number }>().bookId);
    } finally {
      enabled.mockRestore();
      mock.mockRestore();
    }
  });

  it.each(['creation', 'membership', 'resolution'] as const)(
    'rolls back a separate-book decision when %s fails and safely retries it',
    async (failure) => {
      const library = await createLibraryWithFolder(ctx, { mode: 'book_per_folder' });
      const authorName = `Atomic Author ${randomUUID()}`;
      const title = `Atomic Observatory ${randomUUID()}`;
      const original = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/books/metadata-only',
        headers: authHeader(ctx.adminToken),
        payload: { libraryId: library.libraryId, title: `${title} Revised Edition`, authors: [authorName] },
      });
      expect(original.statusCode).toBe(201);
      const bookId = original.json<{ bookId: number }>().bookId;
      const [author] = await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, authorName));
      const collection = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/collections',
        headers: authHeader(ctx.adminToken),
        payload: { name: `Atomic ${randomUUID()}`, icon: 'user', libraryId: library.libraryId, type: 'author', authorId: author!.id },
      });
      expect(collection.statusCode).toBe(201);
      const collectionId = collection.json<{ id: number }>().id;
      const candidate: MetadataCandidate = { provider: 'audible', providerId: randomUUID(), title, authors: [authorName] };
      const audible = ctx.app.get(AudibleDiscoveryService);
      const enabled = vi.spyOn(audible, 'enabledIn').mockReturnValue(true);
      const releases = vi.spyOn(audible, 'releases').mockResolvedValue([candidate]);
      try {
        const check = () =>
          ctx.app.inject({
            method: 'POST',
            url: `/api/v1/collections/${collectionId}/discoveries/check`,
            headers: authHeader(ctx.adminToken),
          });
        expect((await check()).statusCode).toBe(201);
        const list = await ctx.app.inject({
          method: 'GET',
          url: `/api/v1/collections/${collectionId}/discoveries?status=pending`,
          headers: authHeader(ctx.adminToken),
        });
        const [discovery] = list.json<{ items: Array<{ id: number; existingBookIds: number[] }> }>().items;
        expect(discovery!.existingBookIds).toEqual([bookId]);
        const repo = ctx.app.get(CollectionRepository);
        const injected =
          failure === 'creation'
            ? vi.spyOn(ctx.app.get(MetadataOnlyBookService), 'createInTransaction').mockRejectedValueOnce(new Error('injected creation failure'))
            : failure === 'membership'
              ? vi.spyOn(repo, 'addBooks').mockRejectedValueOnce(new Error('injected membership failure'))
              : vi.spyOn(repo, 'updateDiscovery').mockRejectedValueOnce(new Error('injected resolution failure'));
        try {
          const approve = await ctx.app.inject({
            method: 'POST',
            url: `/api/v1/collections/${collectionId}/discoveries/approve`,
            headers: authHeader(ctx.adminToken),
            payload: { discoveryIds: [discovery!.id], confirmations: [{ discoveryId: discovery!.id, separateFromBookIds: [bookId] }] },
          });
          expect(approve.json()).toEqual({ added: 0, pending: 0, failed: 1 });
        } finally {
          injected.mockRestore();
        }
        expect(await ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, library.libraryId))).toHaveLength(1);
        expect(await ctx.db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, collectionId))).toHaveLength(0);
        const [failed] = await ctx.db.select().from(schema.collectionDiscoveries).where(eq(schema.collectionDiscoveries.id, discovery!.id));
        expect(failed).toMatchObject({
          status: 'failed',
          addedBookId: null,
          resolutionType: 'separate',
          resolutionLibraryId: library.libraryId,
          resolutionConflictBookIds: [bookId],
          resolvedAt: null,
        });
        const retry = () =>
          ctx.app.inject({
            method: 'POST',
            url: `/api/v1/collections/${collectionId}/discoveries/retry`,
            headers: authHeader(ctx.adminToken),
            payload: { discoveryIds: [discovery!.id] },
          });
        const concurrent = await Promise.all([retry(), retry()]);
        expect(concurrent.map((response) => response.statusCode)).toContain(201);
        expect(concurrent.every((response) => response.statusCode === 201 || response.statusCode === 409)).toBe(true);
        expect((await retry()).json()).toEqual({ added: 1, pending: 0, failed: 0 });
        const [resolved] = await ctx.db.select().from(schema.collectionDiscoveries).where(eq(schema.collectionDiscoveries.id, discovery!.id));
        expect(resolved).toMatchObject({
          status: 'added',
          resolutionType: 'separate',
          resolutionLibraryId: library.libraryId,
          resolutionConflictBookIds: [bookId],
          resolvedAt: expect.any(Date),
        });
        expect(resolved!.addedBookId).not.toBe(bookId);
        expect(await ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, library.libraryId))).toHaveLength(2);
        expect(await ctx.db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, collectionId))).toHaveLength(1);
        expect((await check()).json()).toMatchObject({ discovered: 0, autoAdded: 0 });
      } finally {
        enabled.mockRestore();
        releases.mockRestore();
      }
    },
  );
});
