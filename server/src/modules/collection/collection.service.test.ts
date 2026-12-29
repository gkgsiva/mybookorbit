import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import { CollectionService } from './collection.service';
import {
  COLLECTION_ERROR_CODES,
  EMPTY_CONTENT_FILTER_RULES,
  PERSONAL_COLLECTIONS_PER_LIBRARY,
  PERSONAL_COLLECTION_MAX_BOOKS,
} from '@bookorbit/types';

function makeUser(overrides?: Partial<RequestUser>): RequestUser {
  return {
    id: 1,
    username: 'collector',
    name: 'Collector',
    email: null,
    active: true,
    isSuperuser: false,
    isDefaultPassword: false,
    tokenVersion: 1,
    settings: {},
    avatarUrl: null,
    provisioningMethod: 'local',
    permissions: [],
    ...overrides,

    contentFilters: EMPTY_CONTENT_FILTER_RULES,
  };
}

function makeCollection(overrides?: Record<string, unknown>) {
  return {
    id: 10,
    userId: 1,
    name: 'Favorites',
    icon: 'FolderOpen',
    description: null,
    isPublic: false,
    coverAspectRatio: '2/3',
    syncToKobo: false,
    displayOrder: 0,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    bookCount: 0,
    libraryId: 100,
    type: 'custom',
    authorId: null,
    seriesId: null,
    legacyAssignmentRequired: false,
    followingEnabled: false,
    autoAddEnabled: false,
    ...overrides,
  };
}

function makeService() {
  const collectionRepo = {
    findAllVisibleForUser: vi.fn(),
    findAllOwnedForUserWithMembership: vi.fn(),
    findById: vi.fn(),
    findByIdForViewer: vi.fn().mockResolvedValue([makeCollection()]),
    insert: vi.fn(),
    insertWithHierarchy: vi.fn(),
    update: vi.fn(),
    updateFollowing: vi.fn(),
    delete: vi.fn(),
    updateDisplayOrders: vi.fn(),
    addBooks: vi.fn(),
    removeBooks: vi.fn(),
    findBookIdsPage: vi.fn(),
    findAllBookIds: vi.fn(),
    buildReadableMembershipWhere: vi.fn(),
    findIncompatibleMembershipBookIds: vi.fn(),
    findMembershipLibraryIds: vi.fn(),
    assignLibrary: vi.fn(),
    findBooksWithFiles: vi.fn(),
    countOwnedInLibrary: vi.fn().mockResolvedValue(0),
    countBooksWith: vi.fn().mockResolvedValue(1),
    findBookLibraryIds: vi.fn().mockImplementation((bookIds: number[]) => Promise.resolve(bookIds.map((id) => ({ id, libraryId: 100 })))),
    findAuthorById: vi.fn(),
    findSeriesById: vi.fn(),
    findAuthorBookIds: vi.fn(),
    findSeriesBookIds: vi.fn(),
    findAuthorBookIdsForBooks: vi.fn(),
    findSeriesBookIdsForBooks: vi.fn(),
  };

  const libraryService = {
    verifyAccess: vi.fn(),
    verifyAccessLevel: vi.fn(),
    findAccessibleLibraryIds: vi.fn().mockResolvedValue([100]),
  };

  const queryBuilder = {
    buildWhere: vi.fn().mockReturnValue({ type: 'where' }),
  };

  const bookService = {
    resolveSelectionToIds: vi.fn(),
    executeBooksQuery: vi.fn(),
    executeJumpBucketsQuery: vi.fn(),
  };

  const achievementEvents = {
    emit: vi.fn(),
  };
  const bookChanges = { notify: vi.fn() };
  const metadataOnlyBookService = { createBatch: vi.fn(), findIdentityMatches: vi.fn() };

  const service = new CollectionService(
    collectionRepo as never,
    libraryService as never,
    queryBuilder as never,
    bookService as never,
    achievementEvents as never,
    bookChanges as never,
    metadataOnlyBookService as never,
  );
  return { service, collectionRepo, libraryService, queryBuilder, bookService, achievementEvents, bookChanges, metadataOnlyBookService };
}

describe('CollectionService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('findAll', () => {
    it('returns all collections for user when membership ids are absent', async () => {
      const { service, collectionRepo } = makeService();
      const user = makeUser();
      collectionRepo.findAllVisibleForUser.mockResolvedValue([makeCollection()]);

      const result = await service.findAll(user);

      expect(collectionRepo.findAllVisibleForUser).toHaveBeenCalledWith(user.id, expect.anything());
      expect(collectionRepo.findAllOwnedForUserWithMembership).not.toHaveBeenCalled();
      expect(result).toEqual([{ ...makeCollection(), isOwner: true }]);
    });

    it('returns public collections as read-only viewer projections with content-filtered counts', async () => {
      const { service, collectionRepo, queryBuilder } = makeService();
      const user = makeUser({ id: 8 });
      const shared = makeCollection({ id: 20, userId: 99, isPublic: true, bookCount: 2 });
      collectionRepo.findAllVisibleForUser.mockResolvedValue([shared]);

      const result = await service.findAll(user);

      expect(queryBuilder.buildWhere).toHaveBeenCalledWith(undefined, {
        accessibleLibraryIds: [100],
        userId: 8,
        timeZone: 'UTC',
        contentFilters: EMPTY_CONTENT_FILTER_RULES,
      });
      expect(result).toEqual([{ ...shared, isOwner: false }]);
    });

    it('returns membership counts when book ids are provided', async () => {
      const { service, collectionRepo } = makeService();
      const user = makeUser();
      collectionRepo.findAllOwnedForUserWithMembership.mockResolvedValue([makeCollection({ memberCount: 2 })]);

      const result = await service.findAll(user, [4, 5]);

      expect(collectionRepo.findAllOwnedForUserWithMembership).toHaveBeenCalledWith(user.id, [4, 5], expect.anything());
      expect(result[0]).toEqual(expect.objectContaining({ memberCount: 2 }));
    });

    it('falls back to the non-membership query when book ids are empty', async () => {
      const { service, collectionRepo } = makeService();
      const user = makeUser();
      collectionRepo.findAllVisibleForUser.mockResolvedValue([makeCollection()]);

      await service.findAll(user, []);

      expect(collectionRepo.findAllVisibleForUser).toHaveBeenCalledWith(user.id, expect.anything());
      expect(collectionRepo.findAllOwnedForUserWithMembership).not.toHaveBeenCalled();
    });

    it('resolves selection payloads before loading membership counts', async () => {
      const { service, collectionRepo, bookService } = makeService();
      const user = makeUser();
      const selection = { query: { libraryId: 5, q: 'dune' } };
      bookService.resolveSelectionToIds.mockResolvedValue([10, 11, 10]);
      collectionRepo.findAllOwnedForUserWithMembership.mockResolvedValue([makeCollection({ memberCount: 2 })]);

      const result = await service.findAllWithSelectionMembership(selection, user);

      expect(bookService.resolveSelectionToIds).toHaveBeenCalledWith(selection, user);
      expect(collectionRepo.findAllOwnedForUserWithMembership).toHaveBeenCalledWith(user.id, [10, 11], expect.anything());
      expect(result[0]).toEqual(expect.objectContaining({ memberCount: 2 }));
    });

    it('uses the plain collection list when a selection resolves to zero books', async () => {
      const { service, collectionRepo, bookService } = makeService();
      bookService.resolveSelectionToIds.mockResolvedValue([]);
      collectionRepo.findAllVisibleForUser.mockResolvedValue([makeCollection()]);

      await service.findAllWithSelectionMembership({ query: { libraryId: 5 } }, makeUser());

      expect(collectionRepo.findAllVisibleForUser).toHaveBeenCalledWith(1, expect.anything());
      expect(collectionRepo.findAllOwnedForUserWithMembership).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('throws NotFoundException when collection does not exist', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([]);

      await expect(service.findOne(10, makeUser())).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when a non-owner accesses another user collection', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ userId: 99 })]);

      await expect(service.findOne(10, makeUser())).rejects.toThrow(ForbiddenException);
    });

    it('allows superuser access to another user collection', async () => {
      const { service, collectionRepo } = makeService();
      const collection = makeCollection({ userId: 99 });
      collectionRepo.findById.mockResolvedValue([collection]);
      collectionRepo.findByIdForViewer.mockResolvedValue([collection]);

      const result = await service.findOne(10, makeUser({ isSuperuser: true }));

      expect(result).toEqual({ ...collection, isOwner: false });
    });

    it('allows a non-owner to read a public collection and preserves viewer-filtered counts', async () => {
      const { service, collectionRepo } = makeService();
      const shared = makeCollection({ userId: 99, isPublic: true, bookCount: 40 });
      const viewerProjection = makeCollection({ userId: 99, isPublic: true, bookCount: 3 });
      collectionRepo.findById.mockResolvedValue([shared]);
      collectionRepo.findByIdForViewer.mockResolvedValue([viewerProjection]);

      const result = await service.findOne(10, makeUser({ id: 8 }));

      expect(result).toEqual({ ...viewerProjection, isOwner: false });
    });
  });

  describe('update', () => {
    it('rejects updates from a non-owner even when the collection is public', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ userId: 99, isPublic: true })]);

      await expect(service.update(10, { name: 'Hijacked' }, makeUser({ id: 8 }))).rejects.toThrow(ForbiddenException);
      expect(collectionRepo.update).not.toHaveBeenCalled();
    });

    it('returns the hydrated collection so derived counts remain available', async () => {
      const { service, collectionRepo } = makeService();
      const existing = makeCollection({ bookCount: 3 });
      const hydrated = makeCollection({ name: 'Updated Favorites', icon: 'FolderHeart', syncToKobo: true, bookCount: 3 });
      collectionRepo.findById.mockResolvedValueOnce([existing]).mockResolvedValueOnce([hydrated]);
      collectionRepo.findByIdForViewer.mockResolvedValue([hydrated]);
      collectionRepo.update.mockResolvedValue([
        {
          id: existing.id,
          userId: existing.userId,
          name: 'Updated Favorites',
          icon: 'FolderHeart',
          description: existing.description,
          syncToKobo: true,
          displayOrder: existing.displayOrder,
          createdAt: existing.createdAt,
          updatedAt: existing.updatedAt,
        },
      ]);

      const result = await service.update(existing.id, { name: 'Updated Favorites', icon: 'FolderHeart', syncToKobo: true }, makeUser());

      expect(collectionRepo.update).toHaveBeenCalledWith(existing.id, existing.userId, {
        name: 'Updated Favorites',
        icon: 'FolderHeart',
        syncToKobo: true,
      });
      expect(collectionRepo.findById).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ ...hydrated, isOwner: true });
    });

    it('maps unique constraint errors to ConflictException semantics', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      collectionRepo.update.mockRejectedValue({ code: '23505' });

      await expect(service.update(10, { name: 'Favorites' }, makeUser())).rejects.toThrow('A collection with this name already exists');
    });

    it('maps wrapped unique constraint errors to ConflictException semantics', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      collectionRepo.update.mockRejectedValue(new Error('duplicate key', { cause: { code: '23505' } }));

      await expect(service.update(10, { name: 'Favorites' }, makeUser())).rejects.toThrow('A collection with this name already exists');
    });

    it('rethrows non-unique update errors', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      collectionRepo.update.mockRejectedValue(new Error('db write failed'));

      await expect(service.update(10, { name: 'Favorites' }, makeUser())).rejects.toThrow('db write failed');
    });

    it('rejects changes that would leave a collection without an icon', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ icon: null })]);

      await expect(service.update(10, { name: 'Favorites' }, makeUser())).rejects.toThrow(BadRequestException);
      expect(collectionRepo.update).not.toHaveBeenCalled();
    });
  });

  describe('grid shape (issue #1926)', () => {
    it('create persists a square grid shape and returns it', async () => {
      const { service, collectionRepo } = makeService();
      const created = makeCollection({ id: 28, userId: 9, coverAspectRatio: '1/1' });
      collectionRepo.insertWithHierarchy.mockResolvedValue([created]);
      collectionRepo.findByIdForViewer.mockResolvedValue([created]);

      const result = await service.create({ name: 'Listening', icon: 'Headphones', libraryId: 100, coverAspectRatio: '1/1' }, makeUser({ id: 9 }));

      expect(collectionRepo.insertWithHierarchy).toHaveBeenCalledWith(expect.objectContaining({ coverAspectRatio: '1/1' }), expect.anything());
      expect(result).toEqual(expect.objectContaining({ coverAspectRatio: '1/1' }));
    });

    it('create leaves the shape to the column default when the payload omits it', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.insertWithHierarchy.mockResolvedValue([makeCollection()]);

      await service.create({ name: 'Favorites', icon: 'FolderOpen', libraryId: 100 }, makeUser());

      const [values] = collectionRepo.insertWithHierarchy.mock.calls[0] as [Record<string, unknown>];
      expect(values.coverAspectRatio).toBeUndefined();
    });

    it('update writes the grid shape and leaves it alone when the payload omits it', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ coverAspectRatio: '1/1' })]);

      const result = await service.update(10, { coverAspectRatio: '1/1' }, makeUser());
      await service.update(10, { name: 'Renamed' }, makeUser());

      expect(collectionRepo.update).toHaveBeenNthCalledWith(1, 10, 1, { coverAspectRatio: '1/1' });
      expect(collectionRepo.update).toHaveBeenNthCalledWith(2, 10, 1, { name: 'Renamed' });
      expect(result).toEqual(expect.objectContaining({ coverAspectRatio: '1/1' }));
    });

    it('reports an unrecognised stored shape as portrait', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ coverAspectRatio: '4/5' })]);

      const result = await service.findOne(10, makeUser());

      expect(result).toEqual(expect.objectContaining({ coverAspectRatio: '2/3' }));
    });
  });

  describe('typed collections', () => {
    it('creates an author-linked collection without enabling following', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findAuthorById.mockResolvedValue([{ id: 41 }]);
      collectionRepo.insertWithHierarchy.mockResolvedValue([makeCollection({ type: 'author', authorId: 41 })]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ type: 'author', authorId: 41 })]);

      const result = await service.create({ name: 'Le Guin', icon: 'User', libraryId: 100, type: 'author', authorId: 41 }, makeUser());

      expect(collectionRepo.insertWithHierarchy).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Le Guin' }),
        expect.objectContaining({
          libraryId: 100,
          type: 'author',
          authorId: 41,
          followingEnabled: false,
          autoAddEnabled: false,
        }),
      );
      expect(result).toEqual(expect.objectContaining({ type: 'author', followingEnabled: false }));
    });

    it.each(['author', 'series'] as const)('creates a collection for a new %s by name', async (type) => {
      const { service, collectionRepo } = makeService();
      collectionRepo.insertWithHierarchy.mockResolvedValue([makeCollection({ type })]);

      await service.create({ libraryId: 100, type, sourceName: 'New Name', name: 'New Name', icon: 'FolderOpen' }, makeUser());

      expect(collectionRepo.findAuthorById).not.toHaveBeenCalled();
      expect(collectionRepo.findSeriesById).not.toHaveBeenCalled();
      expect(collectionRepo.insertWithHierarchy).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type }), 'New Name');
    });

    it('requires an id or a name for author and series collections', async () => {
      const { service, collectionRepo } = makeService();
      for (const type of ['author', 'series'] as const) {
        await expect(service.create({ libraryId: 100, type, name: 'X', icon: 'FolderOpen' }, makeUser())).rejects.toThrow(BadRequestException);
      }
      expect(collectionRepo.insertWithHierarchy).not.toHaveBeenCalled();
    });

    it('matches books only for editors of the library, without the books hidden from them', async () => {
      const { service, libraryService, metadataOnlyBookService } = makeService();
      const match = (bookId: number, confirmed: boolean) => ({ bookId, confirmed });
      metadataOnlyBookService.findIdentityMatches.mockResolvedValue([{ matches: [match(1, false), match(2, true)], overflow: false }]);
      const dto = { libraryId: 100, items: [{ libraryId: 999, title: 'Book', authors: ['A'] }] };
      const user = makeUser();

      await expect(service.matchBooks(dto, user)).resolves.toEqual([{ matches: [match(2, true), match(1, false)] }]);
      expect(metadataOnlyBookService.findIdentityMatches).toHaveBeenCalledWith([expect.objectContaining({ libraryId: 100 })], {
        contentFilters: user.contentFilters,
      });

      libraryService.verifyAccessLevel.mockRejectedValue(new ForbiddenException());
      await expect(service.matchBooks(dto, user)).rejects.toThrow(ForbiddenException);
    });

    it('creates a series-linked collection without enabling following', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findSeriesById.mockResolvedValue([{ id: 73 }]);
      collectionRepo.insertWithHierarchy.mockResolvedValue([makeCollection({ type: 'series', seriesId: 73 })]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ type: 'series', seriesId: 73 })]);

      const result = await service.create({ name: 'Stormlight', icon: 'BookOpen', libraryId: 100, type: 'series', seriesId: 73 }, makeUser());

      expect(collectionRepo.insertWithHierarchy).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Stormlight' }),
        expect.objectContaining({
          libraryId: 100,
          type: 'series',
          seriesId: 73,
          followingEnabled: false,
          autoAddEnabled: false,
        }),
      );
      expect(result).toEqual(expect.objectContaining({ type: 'series', followingEnabled: false }));
    });
  });

  describe('following settings', () => {
    it.each([
      ['author', { authorId: 41, seriesId: null }],
      ['series', { authorId: null, seriesId: 73 }],
    ] as const)('allows following a linked %s collection', async (type, sourceIds) => {
      const { service, collectionRepo } = makeService();
      const collection = makeCollection({ type, ...sourceIds });
      collectionRepo.findById.mockResolvedValue([collection]);
      collectionRepo.findByIdForViewer.mockResolvedValue([collection]);

      await service.updateFollowing(10, { followingEnabled: true }, makeUser());

      expect(collectionRepo.updateFollowing).toHaveBeenCalledWith(
        10,
        expect.objectContaining({ followingEnabled: true, nextDiscoveryAt: expect.any(Date) }),
      );
    });

    it('unfollows without deleting memberships or changing the auto-add preference', async () => {
      const { service, collectionRepo } = makeService();
      const collection = makeCollection({ type: 'author', authorId: 41, autoAddEnabled: true });
      collectionRepo.findById.mockResolvedValue([collection]);
      collectionRepo.findByIdForViewer.mockResolvedValue([collection]);

      await service.updateFollowing(10, { followingEnabled: false }, makeUser());

      expect(collectionRepo.updateFollowing).toHaveBeenCalledWith(10, { followingEnabled: false, nextDiscoveryAt: null });
      expect(collectionRepo.delete).not.toHaveBeenCalled();
      expect(collectionRepo.removeBooks).not.toHaveBeenCalled();
    });

    it('rejects custom collections and public viewers from changing follow settings', async () => {
      const custom = makeService();
      custom.collectionRepo.findById.mockResolvedValue([makeCollection()]);
      await expect(custom.service.updateFollowing(10, { followingEnabled: true }, makeUser())).rejects.toBeInstanceOf(BadRequestException);
      expect(custom.collectionRepo.updateFollowing).not.toHaveBeenCalled();

      const shared = makeService();
      shared.collectionRepo.findById.mockResolvedValue([makeCollection({ userId: 2, isPublic: true, type: 'series', seriesId: 73 })]);
      await expect(shared.service.updateFollowing(10, { followingEnabled: true }, makeUser())).rejects.toBeInstanceOf(ForbiddenException);
      expect(shared.collectionRepo.updateFollowing).not.toHaveBeenCalled();
    });
  });

  describe('create/remove', () => {
    it('creates collection for current user and returns hydrated row', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.insertWithHierarchy.mockResolvedValue([{ id: 25 }]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ id: 25, userId: 9, name: 'New Collection' })]);

      const result = await service.create({ name: 'New Collection', icon: '⭐', libraryId: 100 } as any, makeUser({ id: 9 }));

      expect(collectionRepo.insertWithHierarchy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 9,
          name: 'New Collection',
          icon: '⭐',
          isPublic: false,
          syncToKobo: false,
        }),
        expect.anything(),
      );
      expect(result).toEqual(expect.objectContaining({ id: 25, name: 'New Collection' }));
    });

    it('persists explicit public visibility on create', async () => {
      const { service, collectionRepo } = makeService();
      const created = makeCollection({ id: 26, userId: 9, isPublic: true });
      collectionRepo.insertWithHierarchy.mockResolvedValue([created]);
      collectionRepo.findByIdForViewer.mockResolvedValue([created]);

      await service.create({ name: 'Shared', icon: 'Globe', libraryId: 100, isPublic: true } as never, makeUser({ id: 9 }));

      expect(collectionRepo.insertWithHierarchy).toHaveBeenCalledWith(expect.objectContaining({ userId: 9, isPublic: true }), expect.anything());
    });

    it('persists an explicit Kobo sync flag on create', async () => {
      const { service, collectionRepo } = makeService();
      const created = makeCollection({ id: 27, userId: 9, syncToKobo: true });
      collectionRepo.insertWithHierarchy.mockResolvedValue([created]);
      collectionRepo.findByIdForViewer.mockResolvedValue([created]);

      await service.create({ name: 'On Kobo', icon: 'Tablet', libraryId: 100, syncToKobo: true }, makeUser({ id: 9 }));

      expect(collectionRepo.insertWithHierarchy).toHaveBeenCalledWith(expect.objectContaining({ userId: 9, syncToKobo: true }), expect.anything());
    });

    it('rejects create when icon is empty after trimming', async () => {
      const { service, collectionRepo } = makeService();

      await expect(service.create({ name: 'No Icon', icon: '   ' } as any, makeUser({ id: 9 }))).rejects.toThrow(BadRequestException);
      expect(collectionRepo.insertWithHierarchy).not.toHaveBeenCalled();
    });

    it('maps unique violations from wrapped database errors during create', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.insertWithHierarchy.mockRejectedValue(new Error('constraint fail', { cause: { code: '23505' } }));

      await expect(service.create({ name: 'Favorites', icon: '⭐', libraryId: 100 } as any, makeUser({ id: 9 }))).rejects.toThrow(
        'A collection with this name already exists',
      );
    });

    it('rethrows non-unique create errors', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.insertWithHierarchy.mockRejectedValue(new Error('insert timeout'));

      await expect(service.create({ name: 'Favorites', icon: '⭐', libraryId: 100 } as any, makeUser({ id: 9 }))).rejects.toThrow('insert timeout');
    });

    it('propagates ownership checks on remove and deletes using owner id', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ id: 12, userId: 4 })]);

      await service.remove(12, makeUser({ id: 4 }));
      expect(collectionRepo.delete).toHaveBeenCalledWith(12, 4);
    });

    it('rejects non-owner remove attempts', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ userId: 9 })]);

      await expect(service.remove(12, makeUser({ id: 4 }))).rejects.toThrow(ForbiddenException);
      expect(collectionRepo.delete).not.toHaveBeenCalled();
    });
  });

  describe('announcing changed books', () => {
    const membershipChanges = [
      ['addBooks', (service: CollectionService) => service.addBooks(10, { bookIds: [7] }, makeUser())],
      ['removeBooks', (service: CollectionService) => service.removeBooks(10, { bookIds: [7] }, makeUser())],
      ['remove', (service: CollectionService) => service.remove(10, makeUser())],
    ] as const;

    it.each(membershipChanges)('%s tells the owner of a private collection, and everyone about a shared one', async (_name, act) => {
      for (const [isPublic, expected] of [
        [false, { userId: 1 }],
        [true, { everyone: true }],
      ] as const) {
        const { service, collectionRepo, bookService, bookChanges } = makeService();
        collectionRepo.findById.mockResolvedValue([makeCollection({ isPublic })]);
        collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ isPublic })]);
        bookService.resolveSelectionToIds.mockResolvedValue([7]);

        await act(service);

        expect(bookChanges.notify).toHaveBeenCalledExactlyOnceWith(expected);
      }
    });

    it.each([
      ['a new name', { name: 'Renamed' }, { userId: 1 }],
      ['sharing', { isPublic: true }, { everyone: true }],
      ['a new description', { description: 'Read these' }, null],
    ])('update with %s announces %j as %j', async (_label, change, expected) => {
      const { service, collectionRepo, bookChanges } = makeService();
      collectionRepo.findById.mockResolvedValueOnce([makeCollection()]).mockResolvedValueOnce([makeCollection(change)]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection(change)]);

      await service.update(10, change, makeUser());

      expect(bookChanges.notify.mock.calls).toEqual(expected ? [[expected]] : []);
    });

    it('tells everyone when a shared collection becomes private', async () => {
      const { service, collectionRepo, bookChanges } = makeService();
      collectionRepo.findById.mockResolvedValueOnce([makeCollection({ isPublic: true })]).mockResolvedValueOnce([makeCollection()]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection()]);

      await service.update(10, { isPublic: false }, makeUser());

      expect(bookChanges.notify).toHaveBeenCalledExactlyOnceWith({ everyone: true });
    });
  });

  describe('personal collections of people who cannot edit the library', () => {
    const PERSONAL = { name: 'Mine', icon: 'user', libraryId: 100 };

    function makeReaderService(collection = makeCollection()) {
      const made = makeService();
      made.libraryService.verifyAccessLevel.mockRejectedValue(new ForbiddenException('Insufficient library access level'));
      made.collectionRepo.findById.mockResolvedValue([collection]);
      made.collectionRepo.insertWithHierarchy.mockResolvedValue([collection]);
      return made;
    }

    it('creates a private custom collection', async () => {
      const { service, collectionRepo, libraryService } = makeReaderService();

      await service.create(PERSONAL, makeUser());

      expect(libraryService.verifyAccess).toHaveBeenCalledWith(expect.anything(), 100);
      expect(collectionRepo.insertWithHierarchy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 1, isPublic: false }),
        expect.objectContaining({ libraryId: 100, type: 'custom' }),
      );
    });

    it.each([{ isPublic: true }, { type: 'author' as const, sourceName: 'Someone' }, { type: 'series' as const, seriesId: 3 }])(
      'refuses to create %o',
      async (extra) => {
        const { service, collectionRepo } = makeReaderService();
        await expect(service.create({ ...PERSONAL, ...extra }, makeUser())).rejects.toThrow(ForbiddenException);
        expect(collectionRepo.insertWithHierarchy).not.toHaveBeenCalled();
      },
    );

    it('refuses a library the person cannot open', async () => {
      const { service, collectionRepo, libraryService } = makeReaderService();
      libraryService.verifyAccess.mockRejectedValue(new ForbiddenException('No access to this library'));
      await expect(service.create(PERSONAL, makeUser())).rejects.toThrow('No access to this library');
      expect(collectionRepo.insertWithHierarchy).not.toHaveBeenCalled();
    });

    it('stops at the number of collections', async () => {
      const { service, collectionRepo } = makeReaderService();
      collectionRepo.countOwnedInLibrary.mockResolvedValue(PERSONAL_COLLECTIONS_PER_LIBRARY);
      await expect(service.create(PERSONAL, makeUser())).rejects.toMatchObject({
        response: { errorCode: COLLECTION_ERROR_CODES.collectionLimit },
      });
    });

    it('leaves out books without files and says how many', async () => {
      const { service, collectionRepo, bookService } = makeReaderService();
      bookService.resolveSelectionToIds.mockResolvedValue([7, 8, 9]);
      collectionRepo.findBooksWithFiles.mockResolvedValue([{ id: 9 }, { id: 7 }]);

      const result = await service.addBooks(10, { bookIds: [7, 8, 9] }, makeUser());

      expect(collectionRepo.addBooks).toHaveBeenCalledWith(10, [7, 9]);
      expect(result.skippedBookCount).toBe(1);
    });

    it.each([
      ['no chosen book has files', [], 1, COLLECTION_ERROR_CODES.booksWithoutFiles],
      ['the collection would grow too big', [{ id: 7 }], PERSONAL_COLLECTION_MAX_BOOKS + 1, COLLECTION_ERROR_CODES.bookLimit],
    ])('adds nothing when %s', async (_, withFiles, total, errorCode) => {
      const { service, collectionRepo, bookService } = makeReaderService();
      bookService.resolveSelectionToIds.mockResolvedValue([7]);
      collectionRepo.findBooksWithFiles.mockResolvedValue(withFiles);
      collectionRepo.countBooksWith.mockResolvedValue(total);

      await expect(service.addBooks(10, { bookIds: [7] }, makeUser())).rejects.toMatchObject({ response: { errorCode } });
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
    });

    it('lets the owner rename and delete it, but not share it', async () => {
      const { service, collectionRepo } = makeReaderService();

      await service.update(10, { name: 'Renamed' }, makeUser());
      expect(collectionRepo.update).toHaveBeenCalledWith(10, 1, { name: 'Renamed' });
      await expect(service.update(10, { isPublic: true }, makeUser())).rejects.toThrow(ForbiddenException);
      await service.remove(10, makeUser());
      expect(collectionRepo.delete).toHaveBeenCalledWith(10, 1);
    });

    it.each([{ userId: 2 }, { isPublic: true }, { type: 'author', authorId: 4 }])('does not open up a collection with %o', async (overrides) => {
      const { service, collectionRepo } = makeReaderService(makeCollection(overrides));
      await expect(service.addBooks(10, { bookIds: [7] }, makeUser())).rejects.toThrow(ForbiddenException);
      await expect(service.remove(10, makeUser())).rejects.toThrow(ForbiddenException);
      expect(collectionRepo.delete).not.toHaveBeenCalled();
    });

    it('keeps creating book records for editors', async () => {
      const { service, metadataOnlyBookService } = makeReaderService();
      await expect(service.addDiscoveredBooks(10, { bookIds: [7] }, makeUser())).rejects.toThrow(ForbiddenException);
      expect(metadataOnlyBookService.createBatch).not.toHaveBeenCalled();
    });
  });

  describe('legacy library assignment', () => {
    it('shows incompatible memberships and requires explicit confirmation', async () => {
      const { service, collectionRepo, libraryService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ libraryId: null, legacyAssignmentRequired: true })]);
      collectionRepo.findIncompatibleMembershipBookIds.mockResolvedValue([{ bookId: 7 }, { bookId: 8 }]);

      await expect(service.assignLibrary(10, { libraryId: 100, confirmRemoveIncompatible: false }, makeUser())).rejects.toThrow(
        'Confirm removal of incompatible books',
      );
      expect(libraryService.verifyAccessLevel).toHaveBeenCalledWith(expect.anything(), 100, 'editor');
      expect(collectionRepo.assignLibrary).not.toHaveBeenCalled();
    });

    it('assigns a legacy collection and removes incompatible memberships only after confirmation', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById
        .mockResolvedValueOnce([makeCollection({ libraryId: null, legacyAssignmentRequired: true })])
        .mockResolvedValueOnce([makeCollection({ libraryId: 100, legacyAssignmentRequired: false })]);
      collectionRepo.findIncompatibleMembershipBookIds.mockResolvedValue([{ bookId: 7 }]);
      collectionRepo.assignLibrary.mockResolvedValue([]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ libraryId: 100, legacyAssignmentRequired: false })]);

      const result = await service.assignLibrary(10, { libraryId: 100, confirmRemoveIncompatible: true }, makeUser());

      expect(collectionRepo.assignLibrary).toHaveBeenCalledWith(10, 100, [7]);
      expect(result).toEqual(expect.objectContaining({ libraryId: 100, legacyAssignmentRequired: false }));
    });
  });

  describe('addBooks', () => {
    it('verifies collection ownership and resolves the selection before adding books', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValueOnce([makeCollection()]).mockResolvedValueOnce([makeCollection({ bookCount: 2 })]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ bookCount: 2 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([7, 8]);
      collectionRepo.addBooks.mockResolvedValue([]);
      const selection = { bookIds: [7, 8] };

      const user = makeUser();
      const result = await service.addBooks(10, selection, user);

      expect(bookService.resolveSelectionToIds).toHaveBeenCalledWith(selection, user);
      expect(collectionRepo.addBooks).toHaveBeenCalledWith(10, [7, 8]);
      expect(result).toEqual(expect.objectContaining({ bookCount: 2 }));
    });

    it('deduplicates resolved book ids before writing membership rows', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValueOnce([makeCollection()]).mockResolvedValueOnce([makeCollection({ bookCount: 1 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([7, 7]);

      await service.addBooks(10, { bookIds: [7, 7] }, makeUser());

      expect(collectionRepo.addBooks).toHaveBeenCalledWith(10, [7]);
    });

    it('does not write membership rows when the selection resolves to zero books', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValueOnce([makeCollection()]).mockResolvedValueOnce([makeCollection({ bookCount: 0 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([]);

      const result = await service.addBooks(10, { query: { libraryId: 5 } }, makeUser());

      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
      expect(result).toEqual(expect.objectContaining({ bookCount: 0 }));
    });

    it('propagates selection resolution errors and does not write membership rows', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      bookService.resolveSelectionToIds.mockRejectedValue(new NotFoundException('One or more books were not found'));

      await expect(service.addBooks(10, { bookIds: [7, 8] }, makeUser())).rejects.toThrow(NotFoundException);
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
    });

    it('skips per-library access lookups for superusers', async () => {
      const { service, collectionRepo, bookService, libraryService } = makeService();
      collectionRepo.findById.mockResolvedValueOnce([makeCollection({ userId: 88 })]).mockResolvedValueOnce([makeCollection({ bookCount: 2 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([7, 8]);

      await service.addBooks(10, { bookIds: [7, 8] }, makeUser({ id: 42, isSuperuser: true }));

      expect(libraryService.verifyAccess).not.toHaveBeenCalled();
      expect(collectionRepo.addBooks).toHaveBeenCalledWith(10, [7, 8]);
    });

    it('propagates selection access errors and does not write membership rows', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      bookService.resolveSelectionToIds.mockRejectedValue(new ForbiddenException('No access to this library'));

      await expect(service.addBooks(10, { bookIds: [7] }, makeUser())).rejects.toThrow(ForbiddenException);
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
    });

    it('resolves query selections before adding all matching books', async () => {
      const { service, collectionRepo, bookService } = makeService();
      const selection = { query: { libraryId: 5, q: 'space opera' } };
      collectionRepo.findById.mockResolvedValueOnce([makeCollection()]).mockResolvedValueOnce([makeCollection({ bookCount: 3 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([10, 11, 12]);

      await service.addBooks(10, selection, makeUser());

      expect(bookService.resolveSelectionToIds).toHaveBeenCalledWith(selection, expect.objectContaining({ id: 1 }));
      expect(collectionRepo.addBooks).toHaveBeenCalledWith(10, [10, 11, 12]);
    });

    it('rejects adding books from a different library', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ libraryId: 100 })]);
      collectionRepo.findBookLibraryIds.mockResolvedValue([{ id: 7, libraryId: 200 }]);
      bookService.resolveSelectionToIds.mockResolvedValue([7]);

      await expect(service.addBooks(10, { bookIds: [7] }, makeUser())).rejects.toThrow('Cannot add books from a different library');
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
    });

    it('requires legacy collections to be assigned before adding books', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ libraryId: null, legacyAssignmentRequired: true })]);
      bookService.resolveSelectionToIds.mockResolvedValue([7]);

      await expect(service.addBooks(10, { bookIds: [7] }, makeUser())).rejects.toThrow('Assign a library to this collection before adding books');
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
    });
  });

  describe('getBooks', () => {
    it('returns an empty page when no collection books are visible to the user', async () => {
      const { service, collectionRepo, libraryService, queryBuilder, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      libraryService.findAccessibleLibraryIds.mockResolvedValue([100]);
      collectionRepo.buildReadableMembershipWhere.mockReturnValue('membership-where');
      bookService.executeBooksQuery.mockResolvedValue({ items: [], total: 0, page: 0, size: 50 });
      const user = makeUser();

      const result = await service.getBooks(10, user, 0, 50);

      expect(result).toEqual({ items: [], total: 0, page: 0, size: 50 });
      expect(queryBuilder.buildWhere).toHaveBeenCalledWith(undefined, {
        accessibleLibraryIds: [100],
        userId: 1,
        q: undefined,
        timeZone: 'UTC',
        contentFilters: EMPTY_CONTENT_FILTER_RULES,
      });
      expect(collectionRepo.buildReadableMembershipWhere).toHaveBeenCalledWith(10, user.id, user.isSuperuser);
      expect(bookService.executeBooksQuery).toHaveBeenCalledWith(
        1,
        expect.anything(),
        {
          sort: [{ field: 'collectionOrder', dir: 'asc' }],
          pagination: { page: 0, size: 50 },
        },
        { defaultCollectionId: 10, viewer: expect.objectContaining({ id: 1 }) },
      );
    });

    it('passes collapse, search, and query filters into the shared book query pipeline', async () => {
      const { service, collectionRepo, libraryService, queryBuilder, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      libraryService.findAccessibleLibraryIds.mockResolvedValue([100, 101]);
      collectionRepo.buildReadableMembershipWhere.mockReturnValue('membership-where');
      queryBuilder.buildWhere.mockReturnValue('filter-where');
      bookService.executeBooksQuery.mockResolvedValue({ items: [{ id: 2 }, { id: 1 }], total: 2, page: 0, size: 50 });

      const result = await service.queryBooks(10, makeUser(), {
        filter: { type: 'group', join: 'AND', rules: [{ type: 'rule', field: 'title', operator: 'contains', value: 'Two' }] },
        sort: [{ field: 'title', dir: 'desc' }],
        pagination: { page: 0, size: 50 },
        collapseSeries: true,
        q: 'science',
      });

      expect(queryBuilder.buildWhere).toHaveBeenCalledWith(
        { type: 'group', join: 'AND', rules: [{ type: 'rule', field: 'title', operator: 'contains', value: 'Two' }] },
        {
          accessibleLibraryIds: [100, 101],
          userId: 1,
          q: 'science',
          timeZone: 'UTC',
          contentFilters: EMPTY_CONTENT_FILTER_RULES,
        },
      );
      expect(bookService.executeBooksQuery).toHaveBeenCalledWith(
        1,
        expect.anything(),
        expect.objectContaining({
          sort: [{ field: 'title', dir: 'desc' }],
          pagination: { page: 0, size: 50 },
          collapseSeries: true,
          q: 'science',
        }),
        { defaultCollectionId: 10, viewer: expect.objectContaining({ id: 1 }) },
      );
      expect(result).toEqual({ items: [{ id: 2 }, { id: 1 }], total: 2, page: 0, size: 50 });
    });

    it('propagates ownership errors before loading collection books', async () => {
      const { service, collectionRepo, libraryService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ userId: 999 })]);

      await expect(service.getBooks(10, makeUser(), 0, 50)).rejects.toThrow(ForbiddenException);
      expect(libraryService.findAccessibleLibraryIds).not.toHaveBeenCalled();
    });

    it('allows a non-owner to query a public collection through the viewer access predicate', async () => {
      const { service, collectionRepo, libraryService, queryBuilder, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ userId: 99, isPublic: true })]);
      libraryService.findAccessibleLibraryIds.mockResolvedValue([100]);
      collectionRepo.buildReadableMembershipWhere.mockReturnValue('membership-where');
      queryBuilder.buildWhere.mockReturnValue('viewer-where');
      bookService.executeBooksQuery.mockResolvedValue({ items: [{ id: 7 }], total: 1, page: 0, size: 50 });

      await service.getBooks(10, makeUser({ id: 8 }), 0, 50);

      expect(queryBuilder.buildWhere).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({
          accessibleLibraryIds: [100],
          userId: 8,
          contentFilters: EMPTY_CONTENT_FILTER_RULES,
        }),
      );
      expect(bookService.executeBooksQuery).toHaveBeenCalled();
    });

    it('queryJumpBuckets intersects the membership filter like queryBooks', async () => {
      const { service, collectionRepo, libraryService, queryBuilder, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      libraryService.findAccessibleLibraryIds.mockResolvedValue([100]);
      collectionRepo.buildReadableMembershipWhere.mockReturnValue('membership-where');
      queryBuilder.buildWhere.mockReturnValue('filter-where');
      bookService.executeJumpBucketsQuery.mockResolvedValue({ buckets: [], total: 0, kind: 'letter', granularity: null });

      const query = { sort: [{ field: 'title', dir: 'asc' as const }], pagination: { page: 0, size: 50 } };
      const user = makeUser();
      await service.queryJumpBuckets(10, user, query as never);

      expect(collectionRepo.buildReadableMembershipWhere).toHaveBeenCalledWith(10, user.id, user.isSuperuser);
      expect(bookService.executeJumpBucketsQuery).toHaveBeenCalledWith(1, expect.anything(), query, 'UTC');
    });

    it('queryJumpBuckets propagates ownership errors before delegating', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ userId: 999 })]);

      await expect(service.queryJumpBuckets(10, makeUser(), { sort: [], pagination: { page: 0, size: 50 } } as never)).rejects.toThrow(
        ForbiddenException,
      );
      expect(bookService.executeJumpBucketsQuery).not.toHaveBeenCalled();
    });
  });

  describe('reorder', () => {
    it('delegates reorder writes to repository with current user id', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.updateDisplayOrders.mockResolvedValue(2);
      const user = makeUser({ id: 33 });

      await service.reorder(
        {
          order: [
            { id: 1, displayOrder: 2 },
            { id: 2, displayOrder: 3 },
          ],
        },
        user,
      );

      expect(collectionRepo.updateDisplayOrders).toHaveBeenCalledWith(33, [
        { id: 1, displayOrder: 2 },
        { id: 2, displayOrder: 3 },
      ]);
    });

    it('rethrows repository errors from reorder operations', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.updateDisplayOrders.mockRejectedValue(new Error('db unavailable'));

      await expect(service.reorder({ order: [{ id: 1, displayOrder: 0 }] }, makeUser({ id: 1 }))).rejects.toThrow('db unavailable');
    });

    it('rejects duplicate or non-owned collection IDs instead of silently reordering a subset', async () => {
      const { service, collectionRepo } = makeService();

      await expect(
        service.reorder(
          {
            order: [
              { id: 1, displayOrder: 0 },
              { id: 1, displayOrder: 1 },
            ],
          },
          makeUser(),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(collectionRepo.updateDisplayOrders).not.toHaveBeenCalled();

      collectionRepo.updateDisplayOrders.mockResolvedValue(1);
      await expect(
        service.reorder(
          {
            order: [
              { id: 1, displayOrder: 0 },
              { id: 99, displayOrder: 1 },
            ],
          },
          makeUser(),
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('addDiscoveredBooks', () => {
    const items = [
      { libraryId: 100, title: 'Book One', authors: ['Author One'] },
      { libraryId: 100, title: 'Book Two', authors: ['Author One'] },
    ];

    it('returns consistent counts for created, reused, existing memberships, and ambiguous items', async () => {
      const { service, collectionRepo, metadataOnlyBookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      metadataOnlyBookService.createBatch.mockResolvedValue([
        { bookId: 1, outcome: 'added' },
        { bookId: 2, outcome: 'reused' },
        { bookId: 0, outcome: 'ambiguous', candidates: [3, 4] },
      ]);
      collectionRepo.addBooks.mockResolvedValue([{ bookId: 1 }, { bookId: 2 }]);

      const result = await service.addDiscoveredBooks(
        10,
        { libraryId: 100, items: [...items, { libraryId: 100, title: 'Book Three', authors: ['Author One'] }] },
        makeUser(),
      );

      expect(metadataOnlyBookService.createBatch).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ libraryId: 100, title: 'Book One' })]),
        expect.objectContaining({ id: 1 }),
      );
      expect(collectionRepo.addBooks).toHaveBeenCalledWith(10, [1, 2]);
      expect(result).toEqual({
        selected: 3,
        processed: 3,
        added: 1,
        reused: 1,
        newlyCreated: 1,
        existingReused: 1,
        alreadyInCollection: 0,
        skipped: 0,
        failed: 0,
        ambiguous: 1,
        requiringManualReview: 1,
        total: 3,
        bookIds: [1, 2],
        unresolvedItems: [2],
      });
    });

    it('counts membership conflicts as already in collection on repeated submissions', async () => {
      const { service, collectionRepo, metadataOnlyBookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      metadataOnlyBookService.createBatch.mockResolvedValue([{ bookId: 8, outcome: 'reused' }]);
      collectionRepo.addBooks.mockResolvedValue([]);

      const result = await service.addDiscoveredBooks(10, { libraryId: 100, items: [items[0]!] }, makeUser());

      expect(result).toMatchObject({
        selected: 1,
        processed: 1,
        reused: 0,
        existingReused: 0,
        alreadyInCollection: 1,
        failed: 0,
        ambiguous: 0,
      });
    });

    it('counts repeated resolved book identities as skipped to keep outcomes consistent', async () => {
      const { service, collectionRepo, metadataOnlyBookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      metadataOnlyBookService.createBatch.mockResolvedValue([
        { bookId: 8, outcome: 'added' },
        { bookId: 8, outcome: 'reused' },
      ]);
      collectionRepo.addBooks.mockResolvedValue([{ bookId: 8 }]);

      const result = await service.addDiscoveredBooks(10, { libraryId: 100, items }, makeUser());

      expect(result).toMatchObject({
        selected: 2,
        processed: 2,
        added: 1,
        reused: 0,
        alreadyInCollection: 0,
        skipped: 1,
        failed: 0,
        ambiguous: 0,
      });
    });

    it('rejects source mismatches and cross-library submissions before creating books', async () => {
      const { service, collectionRepo, metadataOnlyBookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ type: 'author', authorId: 9 })]);

      await expect(service.addDiscoveredBooks(10, { authorId: 11, libraryId: 100, items }, makeUser())).rejects.toThrow(BadRequestException);
      await expect(service.addDiscoveredBooks(10, { authorId: 9, libraryId: 101, items }, makeUser())).rejects.toThrow(BadRequestException);
      expect(metadataOnlyBookService.createBatch).not.toHaveBeenCalled();
    });

    it('marks a reused book with a mismatched author as ambiguous without adding it', async () => {
      const { service, collectionRepo, metadataOnlyBookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ type: 'author', authorId: 9 })]);
      collectionRepo.findAuthorById.mockResolvedValue([{ id: 9, name: 'Author One' }]);
      metadataOnlyBookService.createBatch.mockResolvedValue([{ bookId: 44, outcome: 'reused' }]);
      collectionRepo.findAuthorBookIdsForBooks.mockResolvedValue([]);

      const result = await service.addDiscoveredBooks(10, { authorId: 9, libraryId: 100, items: [items[0]!] }, makeUser());

      expect(collectionRepo.findAuthorBookIdsForBooks).toHaveBeenCalledWith(9, 100, [44]);
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
      expect(result).toMatchObject({ selected: 1, processed: 1, ambiguous: 1, failed: 0, bookIds: [] });
    });

    it('marks a reused book with a mismatched series as ambiguous without adding it', async () => {
      const { service, collectionRepo, metadataOnlyBookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ type: 'series', seriesId: 12 })]);
      collectionRepo.findSeriesById.mockResolvedValue([{ id: 12, name: 'North' }]);
      metadataOnlyBookService.createBatch.mockResolvedValue([{ bookId: 44, outcome: 'reused' }]);
      collectionRepo.findSeriesBookIdsForBooks.mockResolvedValue([]);

      const result = await service.addDiscoveredBooks(
        10,
        { seriesId: 12, libraryId: 100, items: [{ ...items[0]!, series: { name: 'North', position: '1' } }] },
        makeUser(),
      );

      expect(collectionRepo.findSeriesBookIdsForBooks).toHaveBeenCalledWith(12, 100, [44]);
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
      expect(result).toMatchObject({ selected: 1, processed: 1, ambiguous: 1, failed: 0, bookIds: [] });
    });

    it('preserves partial failures returned by metadata-only batch creation', async () => {
      const { service, collectionRepo, metadataOnlyBookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      metadataOnlyBookService.createBatch.mockResolvedValue([
        { bookId: 1, outcome: 'added' },
        { bookId: 0, outcome: 'failed' },
      ]);
      collectionRepo.addBooks.mockResolvedValue([{ bookId: 1 }]);

      const result = await service.addDiscoveredBooks(10, { libraryId: 100, items }, makeUser());

      expect(result).toMatchObject({ selected: 2, processed: 2, added: 1, failed: 1, skipped: 0 });
      expect(collectionRepo.addBooks).toHaveBeenCalledWith(10, [1]);
    });

    it('adds paginated author books by ID and reports idempotent membership counts', async () => {
      const { service, collectionRepo, metadataOnlyBookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ type: 'author', authorId: 9 })]);
      collectionRepo.findAuthorBookIdsForBooks.mockResolvedValue([{ bookId: 21 }, { bookId: 22 }]);
      collectionRepo.addBooks.mockResolvedValue([{ bookId: 21 }]);

      const result = await service.addDiscoveredBooks(10, { authorId: 9, libraryId: 100, bookIds: [21, 22] }, makeUser());

      expect(collectionRepo.findAuthorBookIdsForBooks).toHaveBeenCalledWith(9, 100, [21, 22]);
      expect(collectionRepo.addBooks).toHaveBeenCalledWith(10, [21, 22]);
      expect(metadataOnlyBookService.createBatch).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        selected: 2,
        processed: 2,
        reused: 1,
        alreadyInCollection: 1,
        failed: 0,
        ambiguous: 0,
      });
    });

    it('rejects author or series book IDs outside their source collection', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ type: 'author', authorId: 9 })]);
      collectionRepo.findAuthorBookIdsForBooks.mockResolvedValue([{ bookId: 21 }]);

      await expect(service.addDiscoveredBooks(10, { authorId: 9, libraryId: 100, bookIds: [21, 22] }, makeUser())).rejects.toThrow(
        BadRequestException,
      );
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
    });

    it('rejects cross-library book IDs and does not add memberships', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      collectionRepo.findBookLibraryIds.mockResolvedValue([{ id: 21, libraryId: 101 }]);

      await expect(service.addDiscoveredBooks(10, { libraryId: 100, bookIds: [21] }, makeUser())).rejects.toThrow(BadRequestException);
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
    });

    it('rejects requests containing both metadata items and existing book IDs', async () => {
      const { service, collectionRepo } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);

      await expect(service.addDiscoveredBooks(10, { libraryId: 100, items: [items[0]!], bookIds: [21] }, makeUser())).rejects.toThrow(
        BadRequestException,
      );
      expect(collectionRepo.findBookLibraryIds).not.toHaveBeenCalled();
      expect(collectionRepo.addBooks).not.toHaveBeenCalled();
    });
  });

  describe('removeBooks', () => {
    it('updates collection membership and returns hydrated collection', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValueOnce([makeCollection()]).mockResolvedValueOnce([makeCollection({ bookCount: 1 })]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ bookCount: 1 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([7]);
      collectionRepo.removeBooks.mockResolvedValue([{ collectionId: 10, bookId: 7 }]);

      const result = await service.removeBooks(10, { bookIds: [7] }, makeUser());

      expect(bookService.resolveSelectionToIds).toHaveBeenCalledWith({ bookIds: [7] }, expect.objectContaining({ id: 1 }));
      expect(collectionRepo.removeBooks).toHaveBeenCalledWith(10, [7]);
      expect(result).toEqual(expect.objectContaining({ bookCount: 1 }));
    });

    it('deduplicates resolved ids before removing membership rows', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValueOnce([makeCollection()]).mockResolvedValueOnce([makeCollection({ bookCount: 0 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([7, 7]);
      collectionRepo.removeBooks.mockResolvedValue([{ collectionId: 10, bookId: 7 }]);

      await service.removeBooks(10, { bookIds: [7, 7] }, makeUser());

      expect(collectionRepo.removeBooks).toHaveBeenCalledWith(10, [7]);
    });

    it('resolves query selections before removing all matching books', async () => {
      const { service, collectionRepo, bookService } = makeService();
      const selection = { query: { libraryId: 5, q: 'finished' } };
      collectionRepo.findById.mockResolvedValueOnce([makeCollection()]).mockResolvedValueOnce([makeCollection({ bookCount: 0 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([10, 11]);

      await service.removeBooks(10, selection, makeUser());

      expect(bookService.resolveSelectionToIds).toHaveBeenCalledWith(selection, expect.objectContaining({ id: 1 }));
      expect(collectionRepo.removeBooks).toHaveBeenCalledWith(10, [10, 11]);
    });

    it('does not write membership rows when a remove selection resolves to zero books', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValueOnce([makeCollection()]).mockResolvedValueOnce([makeCollection({ bookCount: 0 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([]);

      const result = await service.removeBooks(10, { query: { libraryId: 5 } }, makeUser());

      expect(collectionRepo.removeBooks).not.toHaveBeenCalled();
      expect(result).toEqual(expect.objectContaining({ bookCount: 0 }));
    });

    it('rejects removeBooks calls from non-owners', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection({ userId: 88 })]);

      await expect(service.removeBooks(10, { bookIds: [7] }, makeUser({ id: 1 }))).rejects.toThrow(ForbiddenException);
      expect(bookService.resolveSelectionToIds).not.toHaveBeenCalled();
      expect(collectionRepo.removeBooks).not.toHaveBeenCalled();
    });

    it('allows superusers to remove books from collections they do not own', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById
        .mockResolvedValueOnce([makeCollection({ userId: 88 })])
        .mockResolvedValueOnce([makeCollection({ userId: 88, bookCount: 0 })]);
      collectionRepo.findByIdForViewer.mockResolvedValue([makeCollection({ userId: 88, bookCount: 0 })]);
      bookService.resolveSelectionToIds.mockResolvedValue([7]);
      collectionRepo.removeBooks.mockResolvedValue([{ collectionId: 10, bookId: 7 }]);

      const result = await service.removeBooks(10, { bookIds: [7] }, makeUser({ id: 1, isSuperuser: true }));

      expect(collectionRepo.removeBooks).toHaveBeenCalledWith(10, [7]);
      expect(result).toEqual(expect.objectContaining({ userId: 88, bookCount: 0 }));
    });

    it('throws NotFoundException when removing books from a missing collection', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([]);

      await expect(service.removeBooks(10, { bookIds: [7] }, makeUser())).rejects.toThrow(NotFoundException);
      expect(bookService.resolveSelectionToIds).not.toHaveBeenCalled();
      expect(collectionRepo.removeBooks).not.toHaveBeenCalled();
    });

    it('rethrows repository errors while removing books', async () => {
      const { service, collectionRepo, bookService } = makeService();
      collectionRepo.findById.mockResolvedValue([makeCollection()]);
      bookService.resolveSelectionToIds.mockResolvedValue([7]);
      collectionRepo.removeBooks.mockRejectedValue(new Error('remove failed'));

      await expect(service.removeBooks(10, { bookIds: [7] }, makeUser())).rejects.toThrow('remove failed');
    });
  });
});
