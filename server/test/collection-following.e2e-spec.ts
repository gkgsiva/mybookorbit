import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { of } from 'rxjs';
import type { MetadataCandidate } from '@bookorbit/types';

import * as schema from '../src/db/schema';
import { AudibleDiscoveryService } from '../src/modules/metadata-fetch/audible-discovery.service';
import { MetadataFetchService, type MetadataSearchEvent } from '../src/modules/metadata-fetch/metadata-fetch.service';
import { MetadataOnlyBookService } from '../src/modules/book/metadata-only-book.service';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  createUserAndLogin,
  grantLibraryAccess,
  type AuthorizationMatrixE2EContext,
} from './e2e/authorization-matrix/authorization-matrix-harness';

describe('collection following and discovery (e2e)', { timeout: 120_000 }, () => {
  let ctx!: AuthorizationMatrixE2EContext;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
  }, 60_000);

  afterAll(async () => {
    if (ctx) await closeAuthorizationMatrixE2EContext(ctx);
  });

  async function createMetadataAnchor(libraryId: number, title: string, authorName: string, seriesName: string) {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/books/metadata-only',
      headers: authHeader(ctx.adminToken),
      payload: {
        libraryId,
        title,
        authors: [authorName],
        series: { name: seriesName, position: '1' },
        providerIdentifiers: { fixture: randomUUID() },
      },
    });
    expect(response.statusCode).toBe(201);
    return response.json<{ bookId: number }>().bookId;
  }

  async function createCollection(token: string, payload: Record<string, unknown>) {
    const response = await ctx.app.inject({ method: 'POST', url: '/api/v1/collections', headers: authHeader(token), payload });
    expect(response.statusCode).toBe(201);
    return response.json<{ id: number }>().id;
  }

  async function followCollection(collectionId: number, token: string) {
    const response = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/collections/${collectionId}/following`,
      headers: authHeader(token),
      payload: { followingEnabled: true },
    });
    expect(response.statusCode).toBe(200);
  }

  it('uses controlled author results for Check Now, review, dismissal, and retry', async () => {
    const library = await createLibraryWithFolder(ctx);
    const authorName = `Fixture Author ${randomUUID()}`;
    const seriesName = `Fixture Series ${randomUUID()}`;
    await createMetadataAnchor(library.libraryId, `Anchor ${randomUUID()}`, authorName, seriesName);
    const [author] = await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, authorName));
    expect(author).toBeDefined();

    const collectionId = await createCollection(ctx.adminToken, {
      name: `Following ${randomUUID()}`,
      icon: 'user',
      libraryId: library.libraryId,
      type: 'author',
      authorId: author!.id,
    });
    await followCollection(collectionId, ctx.adminToken);

    const candidateA: MetadataCandidate = {
      provider: 'audible',
      providerId: `audible-${randomUUID()}`,
      title: 'Reviewed fixture title',
      authors: [authorName],
      publishedYear: 2026,
    };
    const candidateB: MetadataCandidate = {
      provider: 'audible',
      providerId: `audible-${randomUUID()}`,
      title: 'Dismissed fixture title',
      authors: [authorName],
    };
    const candidateC: MetadataCandidate = {
      provider: 'audible',
      providerId: `audible-${randomUUID()}`,
      title: 'Retried fixture title',
      authors: [authorName],
    };

    const audible = ctx.app.get(AudibleDiscoveryService);
    const enabledIn = vi.spyOn(audible, 'enabledIn').mockReturnValue(true);
    const releases = vi
      .spyOn(audible, 'releases')
      .mockResolvedValueOnce([candidateA])
      .mockResolvedValueOnce([candidateB, candidateC])
      .mockResolvedValueOnce([candidateB]);
    const metadataOnly = ctx.app.get(MetadataOnlyBookService);
    const createInTransaction = vi.spyOn(metadataOnly, 'createInTransaction');

    try {
      const check = () =>
        ctx.app.inject({
          method: 'POST',
          url: `/api/v1/collections/${collectionId}/discoveries/check`,
          headers: authHeader(ctx.adminToken),
        });
      const firstCheck = await check();
      expect(firstCheck.statusCode).toBe(201);
      expect(firstCheck.json()).toMatchObject({ outcome: 'partial', discovered: 1 });
      expect(releases).toHaveBeenCalledWith(authorName, expect.any(Object), false, expect.any(AbortSignal));

      const pendingResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/collections/${collectionId}/discoveries?status=pending`,
        headers: authHeader(ctx.adminToken),
      });
      expect(pendingResponse.statusCode).toBe(200);
      const pending = pendingResponse.json<{ items: Array<{ id: number; candidate: MetadataCandidate }> }>().items;
      expect(pending).toHaveLength(1);
      const candidateAId = pending[0]!.id;

      const approve = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/approve`,
        headers: authHeader(ctx.adminToken),
        payload: { discoveryIds: [candidateAId] },
      });
      expect(approve.statusCode).toBe(201);
      expect(approve.json()).toEqual({ added: 1, pending: 0, failed: 0 });
      expect(createInTransaction).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({ title: candidateA.title, libraryId: library.libraryId, authors: [authorName] }),
        { separateFromBookIds: undefined, contentFilters: undefined },
      );
      const addedBookId = (
        await ctx.db
          .select({ bookId: schema.collectionBooks.bookId })
          .from(schema.collectionBooks)
          .where(eq(schema.collectionBooks.collectionId, collectionId))
      )[0]?.bookId;
      expect(addedBookId).toBeDefined();
      expect(await ctx.db.select({ id: schema.bookFiles.id }).from(schema.bookFiles).where(eq(schema.bookFiles.bookId, addedBookId!))).toEqual([]);

      const secondCheck = await check();
      expect(secondCheck.statusCode).toBe(201);
      expect(secondCheck.json()).toMatchObject({ discovered: 2 });
      const secondPendingResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/collections/${collectionId}/discoveries?status=pending`,
        headers: authHeader(ctx.adminToken),
      });
      const secondPending = secondPendingResponse.json<{ items: Array<{ id: number; candidate: MetadataCandidate }> }>().items;
      const candidateBId = secondPending.find((item) => item.candidate.providerId === candidateB.providerId)?.id;
      const candidateCId = secondPending.find((item) => item.candidate.providerId === candidateC.providerId)?.id;
      expect(candidateBId).toBeDefined();
      expect(candidateCId).toBeDefined();

      const dismiss = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/dismiss`,
        headers: authHeader(ctx.adminToken),
        payload: { discoveryIds: [candidateBId] },
      });
      expect(dismiss.statusCode).toBe(201);
      expect(dismiss.json()).toEqual({ dismissed: 1 });

      createInTransaction.mockRejectedValueOnce(new Error('simulated creation failure'));
      const failedApproval = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/approve`,
        headers: authHeader(ctx.adminToken),
        payload: { discoveryIds: [candidateCId] },
      });
      expect(failedApproval.statusCode).toBe(201);
      expect(failedApproval.json()).toEqual({ added: 0, pending: 0, failed: 1 });

      const retry = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/retry`,
        headers: authHeader(ctx.adminToken),
        payload: { discoveryIds: [candidateCId] },
      });
      expect(retry.statusCode).toBe(201);
      expect(retry.json()).toEqual({ added: 1, pending: 0, failed: 0 });

      const repeatedCheck = await check();
      expect(repeatedCheck.statusCode).toBe(201);
      expect(repeatedCheck.json()).toMatchObject({ discovered: 0 });
      const dismissed = await ctx.db
        .select({ status: schema.collectionDiscoveries.status })
        .from(schema.collectionDiscoveries)
        .where(eq(schema.collectionDiscoveries.id, candidateBId!));
      expect(dismissed).toEqual([{ status: 'dismissed' }]);
    } finally {
      enabledIn.mockRestore();
      releases.mockRestore();
      createInTransaction.mockRestore();
    }
  });

  it('uses a controlled metadata search result to discover and approve a series volume', async () => {
    const library = await createLibraryWithFolder(ctx);
    const authorName = `Series Fixture Author ${randomUUID()}`;
    const seriesName = `Series Fixture ${randomUUID()}`;
    await createMetadataAnchor(library.libraryId, `Series anchor ${randomUUID()}`, authorName, seriesName);
    const [series] = await ctx.db.select().from(schema.bookSeries).where(eq(schema.bookSeries.name, seriesName));
    expect(series).toBeDefined();

    const reader = await createUserAndLogin(ctx);
    await grantLibraryAccess(ctx, reader.userId, library.libraryId, 'editor');
    const collectionId = await createCollection(reader.accessToken, {
      name: `Series Following ${randomUUID()}`,
      icon: 'library',
      libraryId: library.libraryId,
      type: 'series',
      seriesId: series!.id,
    });
    await followCollection(collectionId, reader.accessToken);

    const candidate: MetadataCandidate = {
      provider: 'googleBooks',
      providerId: `google-${randomUUID()}`,
      title: 'Volume Two Fixture',
      authors: [authorName],
      seriesName,
      seriesIndex: 2,
    };
    const metadataFetch = ctx.app.get(MetadataFetchService);
    const search = vi.spyOn(metadataFetch, 'search').mockReturnValue(of({ kind: 'candidate', candidate } as MetadataSearchEvent));

    try {
      const check = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/check`,
        headers: authHeader(reader.accessToken),
      });
      expect(check.statusCode).toBe(201);
      expect(check.json()).toMatchObject({ outcome: 'partial', discovered: 1 });
      expect(search).toHaveBeenCalledWith(
        expect.objectContaining({ title: seriesName, seriesName, maxCandidatesPerProvider: 20 }),
        undefined,
        expect.any(Object),
      );

      const pendingResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/collections/${collectionId}/discoveries?status=pending`,
        headers: authHeader(reader.accessToken),
      });
      const pending = pendingResponse.json<{ items: Array<{ id: number }> }>().items;
      expect(pending).toHaveLength(1);
      const approval = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/approve`,
        headers: authHeader(reader.accessToken),
        payload: { discoveryIds: [pending[0]!.id] },
      });
      expect(approval.statusCode).toBe(201);
      expect(approval.json()).toEqual({ added: 1, pending: 0, failed: 0 });
      const member = await ctx.db
        .select({ bookId: schema.collectionBooks.bookId })
        .from(schema.collectionBooks)
        .where(eq(schema.collectionBooks.collectionId, collectionId));
      expect(member).toHaveLength(1);
      const membership = await ctx.db
        .select({ seriesIndex: schema.bookSeriesMemberships.seriesIndex })
        .from(schema.bookSeriesMemberships)
        .where(eq(schema.bookSeriesMemberships.bookId, member[0]!.bookId));
      expect(membership).toEqual([{ seriesIndex: '2' }]);
    } finally {
      search.mockRestore();
    }
  });

  it('keeps an exact-title discovery without an ISBN pending until an existing book is confirmed', async () => {
    const library = await createLibraryWithFolder(ctx);
    const authorName = `Ambiguous Author ${randomUUID()}`;
    const title = `Ambiguous title ${randomUUID()}`;
    const bookId = await createMetadataAnchor(library.libraryId, title, authorName, `Series ${randomUUID()}`);
    const [author] = await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, authorName));
    const collectionId = await createCollection(ctx.adminToken, {
      name: `Ambiguous collection ${randomUUID()}`,
      icon: 'user',
      libraryId: library.libraryId,
      type: 'author',
      authorId: author!.id,
    });
    const following = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/collections/${collectionId}/following`,
      headers: authHeader(ctx.adminToken),
      payload: { followingEnabled: true, autoAddEnabled: true },
    });
    expect(following.statusCode).toBe(200);
    const candidate: MetadataCandidate = {
      provider: 'audible',
      providerId: `alternate-${randomUUID()}`,
      title,
      authors: [authorName],
    };
    const audible = ctx.app.get(AudibleDiscoveryService);
    const enabled = vi.spyOn(audible, 'enabledIn').mockReturnValue(true);
    const releases = vi.spyOn(audible, 'releases').mockResolvedValue([candidate]);
    const check = () =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/check`,
        headers: authHeader(ctx.adminToken),
      });
    try {
      const before = await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, bookId));
      const first = await check();
      expect(first.statusCode).toBe(201);
      expect(first.json()).toMatchObject({ discovered: 1, autoAdded: 0 });
      const pendingResponse = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/collections/${collectionId}/discoveries?status=pending`,
        headers: authHeader(ctx.adminToken),
      });
      const pending = pendingResponse.json<{ items: Array<{ id: number }> }>().items;
      expect(pending).toHaveLength(1);
      expect(await ctx.db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, collectionId))).toEqual([]);
      expect(await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, bookId))).toEqual(before);
      const approval = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/approve`,
        headers: authHeader(ctx.adminToken),
        payload: { discoveryIds: [pending[0]!.id], confirmations: [{ discoveryId: pending[0]!.id, bookId }] },
      });
      expect(approval.statusCode).toBe(201);
      expect(approval.json()).toEqual({ added: 1, pending: 0, failed: 0 });
      expect((await check()).json()).toMatchObject({ discovered: 0, autoAdded: 0 });
      const members = await ctx.db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, collectionId));
      expect(members).toHaveLength(1);
      expect(members[0]!.bookId).toBe(bookId);
      expect(await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, bookId))).toEqual(before);
    } finally {
      enabled.mockRestore();
      releases.mockRestore();
    }
  });

  it('keeps a near-title discovery without an ISBN pending for review', async () => {
    const library = await createLibraryWithFolder(ctx);
    const authorName = `Near-title Author ${randomUUID()}`;
    const title = `A Library Adventure ${randomUUID()}`;
    const bookId = await createMetadataAnchor(library.libraryId, `${title} Revised Edition`, authorName, `Series ${randomUUID()}`);
    const [author] = await ctx.db.select().from(schema.authors).where(eq(schema.authors.name, authorName));
    const collectionId = await createCollection(ctx.adminToken, {
      name: `Near-title collection ${randomUUID()}`,
      icon: 'user',
      libraryId: library.libraryId,
      type: 'author',
      authorId: author!.id,
    });
    const following = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/collections/${collectionId}/following`,
      headers: authHeader(ctx.adminToken),
      payload: { followingEnabled: true, autoAddEnabled: true },
    });
    expect(following.statusCode).toBe(200);
    const candidate: MetadataCandidate = { provider: 'audible', providerId: `near-${randomUUID()}`, title, authors: [authorName] };
    const audible = ctx.app.get(AudibleDiscoveryService);
    const enabled = vi.spyOn(audible, 'enabledIn').mockReturnValue(true);
    const releases = vi.spyOn(audible, 'releases').mockResolvedValue([candidate]);
    try {
      const before = await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, bookId));
      const check = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1/collections/${collectionId}/discoveries/check`,
        headers: authHeader(ctx.adminToken),
      });
      expect(check.statusCode).toBe(201);
      expect(check.json()).toMatchObject({ discovered: 1, autoAdded: 0 });
      const pending = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/collections/${collectionId}/discoveries?status=pending`,
        headers: authHeader(ctx.adminToken),
      });
      expect(pending.json<{ items: Array<{ id: number }> }>().items).toHaveLength(1);
      expect(await ctx.db.select().from(schema.books).where(eq(schema.books.libraryId, library.libraryId))).toHaveLength(1);
      expect(await ctx.db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, bookId))).toEqual(before);
      expect(await ctx.db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, collectionId))).toEqual([]);
    } finally {
      enabled.mockRestore();
      releases.mockRestore();
    }
  });
});
