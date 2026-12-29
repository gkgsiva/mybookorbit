import { of } from 'rxjs';
import { ConflictException } from '@nestjs/common';
import type { MetadataCandidate } from '@bookorbit/types';

import { CollectionFollowingService } from './collection-following.service';

const NO_FILTERS = { includeTagIds: [], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [] };
const USER = { id: 1, isSuperuser: false, contentFilters: NO_FILTERS };

const AUTHOR_SOURCE = {
  collectionId: 20,
  userId: 1,
  type: 'author',
  libraryId: 7,
  authorId: 31,
  seriesId: null,
  followingEnabled: true,
  autoAddEnabled: false,
  authorName: 'Ursula K. Le Guin',
  seriesName: null,
  ownerIsSuperuser: false,
  ownerActive: true,
  lastDiscoveryAt: null,
} as const;

const AUTHOR_CANDIDATE: MetadataCandidate = {
  provider: 'audible',
  providerId: 'audible-501',
  title: 'The New Book',
  authors: ['Ursula K. Le Guin'],
  seriesName: 'Earthsea',
  publishedYear: 2027,
};

function makeService(
  options: {
    source?: Record<string, unknown>;
    candidate?: MetadataCandidate;
    autoAddResult?: unknown;
    discoveryStatus?: string;
    isNew?: boolean;
    locked?: boolean;
  } = {},
) {
  let discoveryStatus = options.discoveryStatus ?? 'pending';
  const discovery = {
    id: 60,
    collectionId: AUTHOR_SOURCE.collectionId,
    provider: AUTHOR_CANDIDATE.provider,
    providerId: AUTHOR_CANDIDATE.providerId,
    candidate: options.candidate ?? AUTHOR_CANDIDATE,
    status: discoveryStatus,
  };
  const repo = {
    findDueFollowingCollections: vi.fn().mockResolvedValue([]),
    withDiscoveryLock: vi.fn(async (_id: number, work: () => Promise<unknown>) =>
      options.locked === false ? { locked: false as const } : { locked: true as const, result: await work() },
    ),
    findCollectionSourceAndOwner: vi.fn().mockResolvedValue([{ ...AUTHOR_SOURCE, ...options.source }]),
    withResolutionTransaction: vi.fn((work: (tx: object) => Promise<unknown>) => work({ transaction: true })),
    lockCollectionIdentity: vi.fn().mockResolvedValue([{ ...AUTHOR_SOURCE, ...options.source }]),
    updateDiscoveryCheck: vi.fn().mockResolvedValue([]),
    upsertDiscovery: vi.fn((input: Record<string, unknown>) =>
      Promise.resolve({ ...discovery, ...input, status: discoveryStatus, isNew: options.isNew ?? true }),
    ),
    hasDiscoveries: vi.fn().mockResolvedValue(false),
    findAuthorBookIdsForBooks: vi.fn((_authorId: number, _libraryId: number, bookIds: number[]) =>
      Promise.resolve(bookIds.map((bookId) => ({ bookId }))),
    ),
    findSeriesBookIdsForBooks: vi.fn((_seriesId: number, _libraryId: number, bookIds: number[]) =>
      Promise.resolve(bookIds.map((bookId) => ({ bookId }))),
    ),
    addBooks: vi.fn().mockResolvedValue([{ collectionId: AUTHOR_SOURCE.collectionId, bookId: 55 }]),
    listDiscoveries: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 }),
    resolveDiscoveryMatches: vi.fn().mockResolvedValue([]),
    findDiscoveryById: vi.fn(() => Promise.resolve([{ ...discovery, status: discoveryStatus }])),
    findDiscoveryForUpdate: vi.fn(() => Promise.resolve([{ ...discovery, status: discoveryStatus }])),
    updateDiscovery: vi.fn((_id: number, values: { status: string }) => {
      discoveryStatus = values.status;
      return Promise.resolve([{ ...discovery, status: discoveryStatus }]);
    }),
  };
  const libraryService = { verifyAccessLevel: vi.fn().mockResolvedValue(undefined) };
  const metadataOnlyBooks = {
    createInTransaction: vi.fn(() => {
      const result = options.autoAddResult as { outcome: string; bookId: number } | undefined;
      if (result?.outcome === 'ambiguous') {
        return Promise.reject(new ConflictException({ errorCode: 'AMBIGUOUS_METADATA_ONLY_BOOK' }));
      }
      return Promise.resolve({ outcome: result?.outcome === 'existing' ? 'reused' : 'added', bookId: result?.bookId ?? 55 });
    }),
    finishCreate: vi.fn().mockResolvedValue(undefined),
    findIdentityMatches: vi.fn().mockResolvedValue([{ matches: [{ bookId: 72 }], overflow: false }]),
  };
  const audibleDiscovery = {
    enabledIn: vi.fn().mockReturnValue(true),
    releases: vi.fn().mockResolvedValue([options.candidate ?? AUTHOR_CANDIDATE]),
  };
  const metadataFetch = {
    search: vi.fn().mockReturnValue(of({ kind: 'candidate', candidate: options.candidate ?? AUTHOR_CANDIDATE })),
  };
  const appSettings = { getDiscoveryConfig: vi.fn().mockResolvedValue({}) };
  const config = { get: vi.fn().mockReturnValue(24) };
  const bookChanges = { notify: vi.fn() };
  const contentFilters = { findByUserId: vi.fn().mockResolvedValue({ ...NO_FILTERS, excludeTagIds: [5] }) };
  const notifier = { announce: vi.fn().mockResolvedValue(undefined) };
  const service = new CollectionFollowingService(
    repo as never,
    libraryService as never,
    metadataOnlyBooks as never,
    audibleDiscovery as never,
    metadataFetch as never,
    appSettings as never,
    config as never,
    bookChanges as never,
    contentFilters as never,
    notifier as never,
  );
  return { notifier, service, repo, libraryService, metadataOnlyBooks, audibleDiscovery, metadataFetch, bookChanges };
}

describe('CollectionFollowingService', () => {
  it('records author discoveries for review without creating books when auto-add is disabled', async () => {
    const { service, repo, metadataOnlyBooks, audibleDiscovery } = makeService();

    await expect(service.checkNow(AUTHOR_SOURCE.collectionId, USER)).resolves.toMatchObject({
      outcome: 'partial',
      discovered: 1,
      autoAdded: 0,
    });

    expect(audibleDiscovery.releases).toHaveBeenCalledOnce();
    expect(repo.upsertDiscovery).toHaveBeenCalledWith(
      expect.objectContaining({
        collectionId: AUTHOR_SOURCE.collectionId,
        authorId: AUTHOR_SOURCE.authorId,
        provider: AUTHOR_CANDIDATE.provider,
        providerId: AUTHOR_CANDIDATE.providerId,
        candidate: AUTHOR_CANDIDATE,
      }),
    );
    expect(metadataOnlyBooks.createInTransaction).not.toHaveBeenCalled();
    expect(repo.updateDiscoveryCheck).toHaveBeenCalledWith(
      AUTHOR_SOURCE.collectionId,
      expect.objectContaining({ lastDiscoveryStatus: 'partial', lastDiscoveryAt: expect.any(Date) }),
    );
  });

  it('automatically adds confidently identified candidates as metadata-only books', async () => {
    const { service, repo, metadataOnlyBooks, bookChanges } = makeService({ source: { autoAddEnabled: true } });

    await expect(service.checkNow(AUTHOR_SOURCE.collectionId, USER)).resolves.toMatchObject({ autoAdded: 1 });

    expect(metadataOnlyBooks.createInTransaction).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        libraryId: AUTHOR_SOURCE.libraryId,
        title: AUTHOR_CANDIDATE.title,
        authors: AUTHOR_CANDIDATE.authors,
        publishedYear: AUTHOR_CANDIDATE.publishedYear,
        providerIdentifiers: { audible: AUTHOR_CANDIDATE.providerId },
      }),
      expect.objectContaining({ contentFilters: NO_FILTERS }),
    );
    expect(repo.addBooks).toHaveBeenCalledWith(AUTHOR_SOURCE.collectionId, [55], expect.any(Object));
    expect(repo.updateDiscovery).toHaveBeenCalledWith(
      60,
      expect.objectContaining({
        status: 'added',
        addedBookId: 55,
        autoAdded: true,
        error: null,
      }),
      expect.any(Object),
    );
    expect(bookChanges.notify).toHaveBeenCalledWith({ userId: AUTHOR_SOURCE.userId });
  });

  it('leaves ambiguous automatic matches pending for manual review', async () => {
    const { service, repo } = makeService({
      source: { autoAddEnabled: true },
      autoAddResult: { outcome: 'ambiguous', bookId: 0 },
    });

    await expect(service.checkNow(AUTHOR_SOURCE.collectionId, USER)).resolves.toMatchObject({ autoAdded: 0 });

    expect(repo.addBooks).not.toHaveBeenCalled();
    expect(repo.updateDiscovery).toHaveBeenCalledWith(60, {
      status: 'pending',
      error: 'An existing book match needs review',
    });
  });

  it('does not recreate a dismissed discovery when a provider returns it again', async () => {
    const { service, repo, metadataOnlyBooks } = makeService({ discoveryStatus: 'dismissed' });

    await expect(service.checkNow(AUTHOR_SOURCE.collectionId, USER)).resolves.toMatchObject({ discovered: 0, autoAdded: 0 });

    expect(metadataOnlyBooks.createInTransaction).not.toHaveBeenCalled();
    expect(repo.updateDiscovery).not.toHaveBeenCalled();
  });

  it('uses the bounded scheduled queue for followed collections', async () => {
    const { service, repo, audibleDiscovery } = makeService();
    repo.findDueFollowingCollections.mockResolvedValue([{ collectionId: AUTHOR_SOURCE.collectionId }]);

    await service.runScheduledChecks();

    expect(repo.findDueFollowingCollections).toHaveBeenCalledWith(10);
    expect(audibleDiscovery.releases).toHaveBeenCalledOnce();
    expect(repo.updateDiscoveryCheck).toHaveBeenCalledOnce();
  });

  it('backs off after an unexpected scheduled discovery failure', async () => {
    const { service, repo } = makeService();
    repo.findDueFollowingCollections.mockResolvedValue([{ collectionId: AUTHOR_SOURCE.collectionId }]);
    repo.findCollectionSourceAndOwner.mockRejectedValue(new Error('temporary database failure'));
    const before = Date.now();

    await service.runScheduledChecks();

    expect(repo.updateDiscoveryCheck).toHaveBeenCalledWith(
      AUTHOR_SOURCE.collectionId,
      expect.objectContaining({
        lastDiscoveryStatus: 'failed',
        lastDiscoveryError: 'temporary database failure',
        nextDiscoveryAt: expect.any(Date),
      }),
    );
    const retryAt = repo.updateDiscoveryCheck.mock.calls[0]?.[1].nextDiscoveryAt;
    expect(retryAt?.getTime()).toBeGreaterThanOrEqual(before + 60 * 60 * 1_000);
  });

  it('rejects a manual check when another worker owns the collection lock', async () => {
    const { service } = makeService({ locked: false });

    await expect(service.checkNow(AUTHOR_SOURCE.collectionId, USER)).rejects.toThrow('A discovery check is already running');
  });

  it('supports manual approval and dismissal without changing collection ownership', async () => {
    const { service, repo } = makeService();

    await expect(service.approve(AUTHOR_SOURCE.collectionId, [60, 60], USER)).resolves.toEqual({ added: 1, pending: 0, failed: 0 });

    expect(repo.findAuthorBookIdsForBooks).toHaveBeenCalledWith(AUTHOR_SOURCE.authorId, AUTHOR_SOURCE.libraryId, [55], expect.any(Object));
    expect(repo.addBooks).toHaveBeenCalledWith(AUTHOR_SOURCE.collectionId, [55], expect.any(Object));

    const dismissal = makeService();
    await expect(dismissal.service.dismiss(AUTHOR_SOURCE.collectionId, [60, 60])).resolves.toEqual({ dismissed: 1 });
    expect(dismissal.repo.updateDiscovery).toHaveBeenCalledWith(60, { status: 'dismissed', error: null });
    await dismissal.service.checkNow(AUTHOR_SOURCE.collectionId, USER);
    expect(dismissal.metadataOnlyBooks.createInTransaction).not.toHaveBeenCalled();

    const retry = makeService({ discoveryStatus: 'failed' });
    await expect(retry.service.retry(AUTHOR_SOURCE.collectionId, [60], USER)).resolves.toEqual({ added: 1, pending: 0, failed: 0 });
    expect(retry.repo.updateDiscovery).toHaveBeenCalledWith(
      60,
      expect.objectContaining({
        status: 'added',
        addedBookId: 55,
        autoAdded: false,
        error: null,
      }),
      expect.any(Object),
    );
  });

  it('uses a user-confirmed existing-book identity for an ambiguous candidate', async () => {
    const { service, metadataOnlyBooks, repo } = makeService({ autoAddResult: { outcome: 'existing', bookId: 72 } });

    await expect(service.approve(AUTHOR_SOURCE.collectionId, [60], USER, [{ discoveryId: 60, bookId: 72 }])).resolves.toEqual({
      added: 1,
      pending: 0,
      failed: 0,
    });

    expect(metadataOnlyBooks.createInTransaction).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ confirmedBookId: 72 }),
      expect.objectContaining({ contentFilters: NO_FILTERS }),
    );
    expect(repo.addBooks).toHaveBeenCalledWith(AUTHOR_SOURCE.collectionId, [72], expect.any(Object));
  });

  it('discovers series volumes using provider publication data without fabricating a date', async () => {
    const candidate: MetadataCandidate = {
      provider: 'googleBooks',
      providerId: 'series-volume-9',
      title: 'Ninth Volume',
      authors: ['Author'],
      seriesName: 'Long Series',
    };
    const source = {
      ...AUTHOR_SOURCE,
      type: 'series',
      authorId: null,
      seriesId: 88,
      authorName: null,
      seriesName: 'Long Series',
    };
    const { service, metadataFetch, repo } = makeService({ source, candidate });

    await service.checkNow(AUTHOR_SOURCE.collectionId, USER);

    expect(metadataFetch.search).toHaveBeenCalledWith(expect.objectContaining({ seriesName: 'Long Series' }), undefined, expect.any(Object));
    expect(repo.upsertDiscovery).toHaveBeenCalledWith(expect.objectContaining({ seriesId: 88, candidate }));
  });

  it('leaves publication fields absent when auto-adding a candidate with unknown publication data', async () => {
    const candidate: MetadataCandidate = {
      provider: 'googleBooks',
      providerId: 'series-volume-unknown-date',
      title: 'Volume Without Date',
      authors: ['Author'],
      seriesName: 'Long Series',
    };
    const source = {
      ...AUTHOR_SOURCE,
      type: 'series',
      authorId: null,
      seriesId: 88,
      authorName: null,
      seriesName: 'Long Series',
      autoAddEnabled: true,
    };
    const { service, metadataOnlyBooks } = makeService({ source, candidate });

    await service.checkNow(AUTHOR_SOURCE.collectionId, USER);

    expect(metadataOnlyBooks.createInTransaction).toHaveBeenCalledWith(
      expect.any(Object),
      expect.not.objectContaining({ publishedDate: expect.anything() }),
      expect.objectContaining({ contentFilters: NO_FILTERS }),
    );
    expect(metadataOnlyBooks.createInTransaction).toHaveBeenCalledWith(
      expect.any(Object),
      expect.not.objectContaining({ publishedYear: expect.anything() }),
      expect.objectContaining({ contentFilters: NO_FILTERS }),
    );
  });

  it('records provider failures and schedules a bounded retry without overwriting the last success', async () => {
    const { service, repo, audibleDiscovery } = makeService();
    audibleDiscovery.releases.mockRejectedValue(new Error('provider timeout'));

    await expect(service.checkNow(AUTHOR_SOURCE.collectionId, USER)).resolves.toMatchObject({
      outcome: 'failed',
      discovered: 0,
      lastDiscoveryAt: null,
    });

    expect(repo.updateDiscoveryCheck).toHaveBeenCalledWith(
      AUTHOR_SOURCE.collectionId,
      expect.objectContaining({
        lastDiscoveryStatus: 'failed',
        lastDiscoveryError: 'One or more metadata providers did not complete',
        nextDiscoveryAt: expect.any(Date),
      }),
    );
    expect(repo.upsertDiscovery).not.toHaveBeenCalled();
  });

  it('hides books from the match list the way they are hidden from the reviewer', async () => {
    const { service, metadataOnlyBooks, repo } = makeService();
    repo.listDiscoveries.mockResolvedValue({ items: [{ id: 60, candidate: AUTHOR_CANDIDATE }], total: 1, limit: 50, offset: 0 });
    const hides = { ...NO_FILTERS, excludeTagIds: [9] };

    await service.list(AUTHOR_SOURCE.collectionId, AUTHOR_SOURCE.libraryId, { ...USER, contentFilters: hides }, undefined, 50, 0);
    await service.list(AUTHOR_SOURCE.collectionId, AUTHOR_SOURCE.libraryId, { id: 2, isSuperuser: true, contentFilters: hides }, undefined, 50, 0);

    expect(metadataOnlyBooks.findIdentityMatches).toHaveBeenNthCalledWith(1, expect.any(Array), { contentFilters: hides });
    expect(metadataOnlyBooks.findIdentityMatches).toHaveBeenNthCalledWith(2, expect.any(Array), { contentFilters: undefined });
  });

  it('applies the owner filters to scheduled auto-add and keeps checking after a hidden match', async () => {
    const { service, repo, metadataOnlyBooks } = makeService({ source: { autoAddEnabled: true } });
    repo.findDueFollowingCollections.mockResolvedValue([{ collectionId: AUTHOR_SOURCE.collectionId }]);
    metadataOnlyBooks.createInTransaction.mockRejectedValue(new ConflictException({ errorCode: 'METADATA_ONLY_BOOK_UNAVAILABLE' }));

    await service.runScheduledChecks();

    expect(metadataOnlyBooks.createInTransaction).toHaveBeenCalledWith(expect.any(Object), expect.any(Object), {
      separateFromBookIds: undefined,
      contentFilters: { ...NO_FILTERS, excludeTagIds: [5] },
    });
    expect(repo.updateDiscovery).toHaveBeenCalledWith(60, expect.objectContaining({ status: 'failed' }));
    expect(repo.updateDiscoveryCheck).toHaveBeenCalledWith(AUTHOR_SOURCE.collectionId, expect.objectContaining({ lastDiscoveryStatus: 'partial' }));
  });

  describe('news', () => {
    const recent = { ...AUTHOR_CANDIDATE, publishedYear: new Date().getUTCFullYear() };
    const checked = { lastDiscoveryAt: new Date('2026-01-01') };

    async function announced(options: Parameters<typeof makeService>[0], prepare?: (made: ReturnType<typeof makeService>) => void) {
      const made = makeService({ candidate: recent, ...options });
      made.metadataOnlyBooks.findIdentityMatches.mockResolvedValue([{ matches: [], overflow: false }]);
      made.repo.findDueFollowingCollections.mockResolvedValue([{ collectionId: AUTHOR_SOURCE.collectionId }]);
      prepare?.(made);
      await made.service.runScheduledChecks();
      const found = made.notifier.announce.mock.calls[0]?.[1] as Array<{ title: string }>;
      return found.map((book) => book.title);
    }

    it('announces a book that an earlier check did not find', async () => {
      expect(await announced({ source: checked })).toEqual(['The New Book']);
      expect(await announced({}, ({ repo }) => repo.hasDiscoveries.mockResolvedValue(true))).toEqual(['The New Book']);
    });

    it('stays quiet about the first check, known books, old books and books in the library', async () => {
      expect(await announced({})).toEqual([]);
      expect(await announced({ source: checked, isNew: false })).toEqual([]);
      expect(await announced({ source: checked, candidate: { ...recent, publishedYear: 1968 } })).toEqual([]);
      const withMatch = (match: object) =>
        announced({ source: checked }, ({ metadataOnlyBooks }) =>
          metadataOnlyBooks.findIdentityMatches.mockResolvedValue([{ matches: [{ bookId: 72, ...match }], overflow: false }]),
        );
      expect(await withMatch({ confirmed: true, reasons: ['provider'] })).toEqual([]);
      expect(await withMatch({ confirmed: false, reasons: ['title', 'author'] })).toEqual([]);
      expect(await withMatch({ confirmed: false, reasons: ['similar-title', 'author'] })).toEqual(['The New Book']);
    });

    it('does not announce what a person sees on the screen', async () => {
      const { service, notifier } = makeService({ source: checked, candidate: recent });
      await service.checkNow(AUTHOR_SOURCE.collectionId, USER);
      expect(notifier.announce).toHaveBeenCalledWith(expect.anything(), []);
    });

    it('announces what it found before the check broke off', async () => {
      const found = await announced({ source: { ...checked, autoAddEnabled: true } }, ({ repo }) =>
        repo.withResolutionTransaction.mockRejectedValue(new ConflictException('changed')),
      );
      expect(found).toEqual(['The New Book']);
    });
  });
});
