import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, type SQL } from 'drizzle-orm';

import {
  COLLECTION_ERROR_CODES,
  PERSONAL_COLLECTIONS_PER_LIBRARY,
  PERSONAL_COLLECTION_MAX_BOOKS,
  isSameName,
  normalizeCoverAspectRatio,
  type BookQuery,
  type BooksPage,
  type JumpBucketsQuery,
  type JumpBucketsResponse,
  type LibraryBookMatches,
} from '@bookorbit/types';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { resolveTimeZone } from '../../common/utils/timezone.utils';
import type { RequestUser } from '../../common/types/request-user';
import { normalizeIconValue } from '../../common/utils/icon-value.utils';
import type { Collection as CollectionRow } from '../../db/schema/collections';
import { BookService } from '../book/book.service';
import { BookQueryBuilder } from '../book/book-query-builder.service';
import { LibraryService } from '../library/library.service';
import { AchievementEventsService, ACHIEVEMENT_EVENT_COLLECTION_CREATED } from '../achievement/achievement-events.service';
import { CollectionBooksDto } from './dto/collection-books.dto';
import { CreateCollectionDto } from './dto/create-collection.dto';
import { ReorderCollectionsDto } from './dto/reorder-collections.dto';
import { UpdateCollectionDto } from './dto/update-collection.dto';
import { AssignCollectionLibraryDto } from './dto/assign-collection-library.dto';
import { CollectionRepository } from './collection.repository';
import { MetadataOnlyBookService, requesterContentFilters } from '../book/metadata-only-book.service';
import type { CreateMetadataOnlyBookDto } from '../book/dto/create-metadata-only-book.dto';
import type { DiscoverBooksDto } from './dto/discover-books.dto';
import type { MatchBooksDto } from './dto/match-books.dto';
import type { UpdateCollectionFollowingDto } from './dto/update-collection-following.dto';
import { CollectionFollowingService } from './collection-following.service';

const COLLECTION_NOT_FOUND_MESSAGE = 'Collection not found';
const COLLECTION_ACCESS_DENIED_MESSAGE = 'No access to this collection';
const MAX_MATCHES_PER_BOOK = 10;

type CollectionWithHierarchy = CollectionRow & {
  libraryId: number | null;
  type: 'custom' | 'author' | 'series';
  authorId: number | null;
  seriesId: number | null;
  legacyAssignmentRequired: boolean;
  followingEnabled: boolean;
  autoAddEnabled: boolean;
  lastDiscoveryAt: Date | null;
  nextDiscoveryAt: Date | null;
  lastDiscoveryStatus: 'complete' | 'partial' | 'failed' | null;
};

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const directCode = (error as { code?: unknown }).code;
  if (directCode === '23505') return true;

  if (!(error instanceof Error)) return false;
  const causeCode = (error.cause as { code?: unknown } | undefined)?.code;
  return causeCode === '23505';
}

@Injectable()
export class CollectionService {
  private readonly logger = new Logger(CollectionService.name);

  constructor(
    private readonly collectionRepo: CollectionRepository,
    private readonly libraryService: LibraryService,
    private readonly queryBuilder: BookQueryBuilder,
    private readonly bookService: BookService,
    private readonly achievementEvents: AchievementEventsService,
    private readonly bookChanges: BookChangesService,
    private readonly metadataOnlyBookService?: MetadataOnlyBookService,
    private readonly followingService?: CollectionFollowingService,
  ) {}

  private async assertReadAccess(collection: CollectionWithHierarchy, user: RequestUser): Promise<void> {
    if (!collection.isPublic && collection.userId !== user.id && !user.isSuperuser) {
      throw new ForbiddenException(COLLECTION_ACCESS_DENIED_MESSAGE);
    }
    if (collection.libraryId != null) {
      await this.libraryService.verifyAccess(user, collection.libraryId);
    }
  }

  private assertWriteAccess(collection: CollectionRow, user: RequestUser): void {
    if (collection.userId !== user.id && !user.isSuperuser) {
      throw new ForbiddenException('Cannot modify this collection');
    }
  }

  /** Smart scopes can ask for a collection by name, and a shared one answers for everybody. */
  private announceChange(collection: CollectionRow, alsoShared = false): void {
    this.bookChanges.notify(collection.isPublic || alsoShared ? { everyone: true } : { userId: collection.userId });
  }

  private async getCollectionOrThrow(id: number): Promise<CollectionWithHierarchy> {
    const [collection] = await this.collectionRepo.findById(id);
    if (!collection) throw new NotFoundException(COLLECTION_NOT_FOUND_MESSAGE);
    return {
      ...collection,
      libraryId: collection.libraryId ?? null,
      type: collection.type ?? 'custom',
      authorId: collection.authorId ?? null,
      seriesId: collection.seriesId ?? null,
      legacyAssignmentRequired: collection.legacyAssignmentRequired ?? true,
      followingEnabled: collection.followingEnabled ?? false,
      autoAddEnabled: collection.autoAddEnabled ?? false,
      lastDiscoveryAt: collection.lastDiscoveryAt ?? null,
      nextDiscoveryAt: collection.nextDiscoveryAt ?? null,
      lastDiscoveryStatus: collection.lastDiscoveryStatus ?? null,
    };
  }

  private assertFollowableCollection(collection: CollectionWithHierarchy): void {
    if (collection.type === 'custom') {
      throw new BadRequestException('Custom collections cannot follow authors or series');
    }
    if (collection.libraryId == null || (collection.type === 'author' ? collection.authorId == null : collection.seriesId == null)) {
      throw new BadRequestException('The collection must have a library and a linked source');
    }
  }

  private getFollowingService(): CollectionFollowingService {
    if (!this.followingService) throw new BadRequestException('Collection following is unavailable');
    return this.followingService;
  }

  async updateFollowing(id: number, dto: UpdateCollectionFollowingDto, user: RequestUser) {
    const collection = await this.getWritableCollectionOrThrow(id, user);
    this.assertFollowableCollection(collection);
    if (dto.followingEnabled === undefined && dto.autoAddEnabled === undefined) {
      throw new BadRequestException('At least one following setting is required');
    }
    await this.collectionRepo.updateFollowing(id, {
      ...(dto.followingEnabled !== undefined
        ? { followingEnabled: dto.followingEnabled, nextDiscoveryAt: dto.followingEnabled ? new Date() : null }
        : {}),
      ...(dto.autoAddEnabled !== undefined ? { autoAddEnabled: dto.autoAddEnabled } : {}),
    });
    const [updated] = await this.collectionRepo.findById(id);
    if (!updated) throw new NotFoundException(COLLECTION_NOT_FOUND_MESSAGE);
    return this.hydrateForViewer(updated, user);
  }

  async checkForNewBooks(id: number, user: RequestUser) {
    const collection = await this.getWritableCollectionOrThrow(id, user);
    this.assertFollowableCollection(collection);
    return this.getFollowingService().checkNow(id, user);
  }

  async listDiscoveries(id: number, user: RequestUser, status: string | undefined, limit: number, offset: number) {
    const collection = await this.getWritableCollectionOrThrow(id, user);
    this.assertFollowableCollection(collection);
    return this.getFollowingService().list(id, collection.libraryId!, user, status, limit, offset);
  }

  async approveDiscoveries(
    id: number,
    discoveryIds: number[],
    confirmations: Array<{ discoveryId: number; bookId?: number; separateFromBookIds?: number[] }> | undefined,
    user: RequestUser,
  ) {
    const collection = await this.getWritableCollectionOrThrow(id, user);
    this.assertFollowableCollection(collection);
    return this.getFollowingService().approve(id, discoveryIds, user, confirmations);
  }

  async dismissDiscoveries(id: number, discoveryIds: number[], user: RequestUser) {
    const collection = await this.getWritableCollectionOrThrow(id, user);
    this.assertFollowableCollection(collection);
    return this.getFollowingService().dismiss(id, discoveryIds);
  }

  async retryDiscoveries(id: number, discoveryIds: number[], user: RequestUser) {
    const collection = await this.getWritableCollectionOrThrow(id, user);
    this.assertFollowableCollection(collection);
    return this.getFollowingService().retry(id, discoveryIds, user);
  }

  private async getReadableCollectionOrThrow(id: number, user: RequestUser): Promise<CollectionWithHierarchy> {
    const collection = await this.getCollectionOrThrow(id);
    await this.assertReadAccess(collection, user);
    return collection;
  }

  private async getWritableCollectionOrThrow(id: number, user: RequestUser): Promise<CollectionWithHierarchy> {
    const collection = await this.getCollectionOrThrow(id);
    this.assertWriteAccess(collection, user);
    if (collection.libraryId != null) {
      await this.libraryService.verifyAccessLevel(user, collection.libraryId, 'editor');
    }
    return collection;
  }

  private async canEditLibrary(user: RequestUser, libraryId: number): Promise<boolean> {
    try {
      await this.libraryService.verifyAccessLevel(user, libraryId, 'editor');
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  /**
   * For what an owner may do with a personal collection too. Without editor access to its library, the
   * collection has to be private and hand-picked, so nothing here changes what other people see.
   */
  private async getOwnCollectionOrThrow(id: number, user: RequestUser): Promise<{ collection: CollectionWithHierarchy; isPersonal: boolean }> {
    const collection = await this.getCollectionOrThrow(id);
    this.assertWriteAccess(collection, user);
    if (collection.libraryId == null || (await this.canEditLibrary(user, collection.libraryId))) return { collection, isPersonal: false };
    await this.libraryService.verifyAccess(user, collection.libraryId);
    if (collection.isPublic || collection.type !== 'custom') throw new ForbiddenException('Insufficient library access level');
    return { collection, isPersonal: true };
  }

  private async assertMayCreatePersonal(dto: CreateCollectionDto, libraryId: number, user: RequestUser): Promise<void> {
    await this.libraryService.verifyAccess(user, libraryId);
    if ((dto.type ?? 'custom') !== 'custom') throw new ForbiddenException('Author and series collections need editor access to the library');
    if (dto.isPublic) throw new ForbiddenException('Sharing a collection needs editor access to the library');
    if ((await this.collectionRepo.countOwnedInLibrary(user.id, libraryId)) >= PERSONAL_COLLECTIONS_PER_LIBRARY) {
      throw new ForbiddenException({
        message: `You can have up to ${PERSONAL_COLLECTIONS_PER_LIBRARY} collections in this library`,
        errorCode: COLLECTION_ERROR_CODES.collectionLimit,
        errorMeta: { limit: PERSONAL_COLLECTIONS_PER_LIBRARY },
      });
    }
  }

  /** The chosen books a personal collection may hold. Books without files are left out, not refused. */
  private async selectPersonalBooks(collection: CollectionWithHierarchy, bookIds: number[], user: RequestUser): Promise<number[]> {
    const rows = await this.collectionRepo.findBooksWithFiles(bookIds, collection.libraryId!, await this.buildViewerBookWhere(user));
    const withFiles = new Set(rows.map((row) => row.id));
    const allowed = bookIds.filter((bookId) => withFiles.has(bookId));
    if (allowed.length === 0) {
      throw new BadRequestException({
        message: 'Only books of this library that have files can be added',
        errorCode: COLLECTION_ERROR_CODES.booksWithoutFiles,
      });
    }
    if (
      allowed.length > PERSONAL_COLLECTION_MAX_BOOKS ||
      (await this.collectionRepo.countBooksWith(collection.id, allowed)) > PERSONAL_COLLECTION_MAX_BOOKS
    ) {
      throw new ForbiddenException({
        message: `A collection can have up to ${PERSONAL_COLLECTION_MAX_BOOKS} books`,
        errorCode: COLLECTION_ERROR_CODES.bookLimit,
        errorMeta: { limit: PERSONAL_COLLECTION_MAX_BOOKS },
      });
    }
    return allowed;
  }

  private toResponse<T extends CollectionRow & { bookCount: number }>(collection: T, user: RequestUser) {
    return { ...collection, coverAspectRatio: normalizeCoverAspectRatio(collection.coverAspectRatio), isOwner: collection.userId === user.id };
  }

  private async buildViewerBookWhere(user: RequestUser): Promise<SQL | undefined> {
    const libraryIds = await this.libraryService.findAccessibleLibraryIds(user);
    const timeZone = resolveTimeZone((user.settings as { timezone?: unknown } | undefined)?.timezone, 'UTC');
    return this.queryBuilder.buildWhere(undefined, {
      accessibleLibraryIds: libraryIds,
      userId: user.id,
      timeZone,
      contentFilters: user.isSuperuser ? undefined : user.contentFilters,
    });
  }

  private async hydrateForViewer(collection: CollectionRow, user: RequestUser) {
    const visibleBooksWhere = await this.buildViewerBookWhere(user);
    const [hydrated] = await this.collectionRepo.findByIdForViewer(collection.id, user.id, user.isSuperuser, visibleBooksWhere);
    if (!hydrated) throw new NotFoundException(COLLECTION_NOT_FOUND_MESSAGE);
    return this.toResponse(hydrated, user);
  }

  private buildErrorLogFields(error: unknown): { errorClass: string; errorMessage: string } {
    const errorClass = error instanceof Error ? error.name : 'Error';
    const errorMessage = sanitizeLogValue(error instanceof Error ? error.message : String(error));
    return { errorClass, errorMessage };
  }

  private getSelectionMode(dto: CollectionBooksDto): 'ids' | 'query' {
    return dto.query ? 'query' : 'ids';
  }

  private getRequestedCount(dto: CollectionBooksDto): number {
    return dto.bookIds?.length ?? 0;
  }

  private async resolveSelectionBookIds(dto: CollectionBooksDto, user: RequestUser): Promise<number[]> {
    const ids = await this.bookService.resolveSelectionToIds(dto, user);
    return [...new Set(ids)];
  }

  async findAll(user: RequestUser, bookIds?: number[]) {
    const visibleBooksWhere = await this.buildViewerBookWhere(user);
    const accessibleLibraryIds = new Set(await this.libraryService.findAccessibleLibraryIds(user));
    const visibleToUser = <T extends CollectionWithHierarchy>(collection: T): boolean => {
      if (collection.userId === user.id || user.isSuperuser) return true;
      if (!collection.isPublic) return false;
      return collection.libraryId == null || accessibleLibraryIds.has(collection.libraryId);
    };
    if (bookIds && bookIds.length > 0) {
      const collections = await this.collectionRepo.findAllOwnedForUserWithMembership(user.id, bookIds, visibleBooksWhere);
      return collections.filter(visibleToUser).map((collection) => this.toResponse(collection, user));
    }
    const collections = await this.collectionRepo.findAllVisibleForUser(user.id, visibleBooksWhere);
    return collections.filter(visibleToUser).map((collection) => this.toResponse(collection, user));
  }

  /** Backs the add-to-collection sheet: the user's own collections, flagged with existing membership. */
  async findAllWithSelectionMembership(dto: CollectionBooksDto, user: RequestUser) {
    const bookIds = await this.resolveSelectionBookIds(dto, user);
    const visibleBooksWhere = await this.buildViewerBookWhere(user);
    if (bookIds.length > 0) return this.collectionRepo.findAllOwnedForUserWithMembership(user.id, bookIds, visibleBooksWhere);
    const collections = await this.collectionRepo.findAllVisibleForUser(user.id, visibleBooksWhere);
    return collections.filter((collection) => collection.userId === user.id);
  }

  /** For features that read a collection's books themselves: throws unless the reader may open it. */
  async assertReadable(id: number, user: RequestUser): Promise<void> {
    await this.getReadableCollectionOrThrow(id, user);
  }

  async findOne(id: number, user: RequestUser) {
    const collection = await this.getReadableCollectionOrThrow(id, user);
    return this.hydrateForViewer(collection, user);
  }

  async create(dto: CreateCollectionDto, user: RequestUser) {
    const icon = normalizeIconValue(dto.icon);
    if (!icon) {
      throw new BadRequestException('Icon is required');
    }
    if (dto.libraryId == null) {
      throw new BadRequestException('libraryId is required');
    }
    if (!(await this.canEditLibrary(user, dto.libraryId))) await this.assertMayCreatePersonal(dto, dto.libraryId, user);
    const type = dto.type ?? 'custom';
    const newSourceName = type !== 'custom' && dto.authorId == null && dto.seriesId == null ? dto.sourceName : undefined;
    if (type === 'author' && dto.authorId == null && !newSourceName) {
      throw new BadRequestException('authorId or sourceName is required for author collections');
    }
    if (type === 'series' && dto.seriesId == null && !newSourceName) {
      throw new BadRequestException('seriesId or sourceName is required for series collections');
    }
    if (type === 'author' && !newSourceName) {
      const [author] = await this.collectionRepo.findAuthorById(dto.authorId!);
      if (!author) throw new NotFoundException('Author not found');
    }
    if (type === 'series' && !newSourceName) {
      const [series] = await this.collectionRepo.findSeriesById(dto.seriesId!);
      if (!series) throw new NotFoundException('Series not found');
    }
    try {
      const [inserted] = await this.collectionRepo.insertWithHierarchy(
        {
          userId: user.id,
          name: dto.name,
          icon,
          description: dto.description ?? null,
          isPublic: dto.isPublic ?? false,
          coverAspectRatio: dto.coverAspectRatio,
          syncToKobo: dto.syncToKobo ?? false,
        },
        {
          libraryId: dto.libraryId,
          type,
          authorId: type === 'author' ? dto.authorId : null,
          seriesId: type === 'series' ? dto.seriesId : null,
          legacyAssignmentRequired: false,
          followingEnabled: false,
          autoAddEnabled: false,
        },
        ...(newSourceName ? [newSourceName] : []),
      );
      this.achievementEvents.emit(ACHIEVEMENT_EVENT_COLLECTION_CREATED, {
        userId: user.id,
        collectionId: inserted.id,
      });
      return this.hydrateForViewer(inserted, user);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('A collection with this name already exists');
      }
      throw error;
    }
  }

  async update(id: number, dto: UpdateCollectionDto, user: RequestUser) {
    const { collection: existing, isPersonal } = await this.getOwnCollectionOrThrow(id, user);
    if (isPersonal && dto.isPublic) throw new ForbiddenException('Sharing a collection needs editor access to the library');
    const icon = dto.icon !== undefined ? normalizeIconValue(dto.icon) : normalizeIconValue(existing.icon);
    if (!icon) {
      throw new BadRequestException('Icon is required');
    }

    try {
      await this.collectionRepo.update(id, existing.userId, {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.icon !== undefined && { icon }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.isPublic !== undefined && { isPublic: dto.isPublic }),
        ...(dto.coverAspectRatio !== undefined && { coverAspectRatio: dto.coverAspectRatio }),
        ...(dto.syncToKobo !== undefined && { syncToKobo: dto.syncToKobo }),
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('A collection with this name already exists');
      }
      throw error;
    }

    const [updated] = await this.collectionRepo.findById(id);
    if (!updated) throw new NotFoundException(COLLECTION_NOT_FOUND_MESSAGE);
    if (updated.name !== existing.name || updated.isPublic !== existing.isPublic) this.announceChange(updated, existing.isPublic);
    return this.hydrateForViewer(updated, user);
  }

  async remove(id: number, user: RequestUser) {
    const { collection: existing } = await this.getOwnCollectionOrThrow(id, user);
    await this.collectionRepo.delete(id, existing.userId);
    this.announceChange(existing);
  }

  async reorder(dto: ReorderCollectionsDto, user: RequestUser) {
    const event = 'collection.reorder';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] userId=${user.id} itemCount=${dto.order.length} - reorder collections started`);
    try {
      const distinctIds = new Set(dto.order.map((item) => item.id));
      if (distinctIds.size !== dto.order.length) {
        throw new BadRequestException('Duplicate collection IDs are not allowed in reorder payload');
      }
      const updatedCount = await this.collectionRepo.updateDisplayOrders(user.id, dto.order);
      if (updatedCount !== dto.order.length) {
        throw new ForbiddenException('Cannot reorder one or more collections');
      }
      this.logger.log(
        `[${event}] [end] userId=${user.id} durationMs=${Date.now() - startedAt} itemCount=${dto.order.length} - reorder collections completed`,
      );
    } catch (error) {
      const { errorClass, errorMessage } = this.buildErrorLogFields(error);
      this.logger.warn(
        `[${event}] [fail] userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${errorMessage}" - reorder collections failed`,
      );
      throw error;
    }
  }

  async getLibraryAssignment(id: number, user: RequestUser, libraryId?: number) {
    const { collection } = await this.getOwnCollectionOrThrow(id, user);
    if (!collection.legacyAssignmentRequired) {
      return {
        legacyAssignmentRequired: false,
        libraryId: collection.libraryId,
        incompatibleBookCount: 0,
        incompatibleBookIds: [],
        membershipLibraryIds: [],
      };
    }
    const [incompatibleBookIds, membershipLibraryIds] = await Promise.all([
      libraryId == null ? [] : this.collectionRepo.findIncompatibleMembershipBookIds(id, libraryId),
      this.collectionRepo.findMembershipLibraryIds(id),
    ]);
    return {
      legacyAssignmentRequired: true,
      libraryId: null,
      incompatibleBookCount: incompatibleBookIds.length,
      incompatibleBookIds: incompatibleBookIds.map((row) => row.bookId),
      membershipLibraryIds: membershipLibraryIds.map((row) => row.libraryId),
    };
  }

  async assignLibrary(id: number, dto: AssignCollectionLibraryDto, user: RequestUser) {
    const collection = await this.getWritableCollectionOrThrow(id, user);
    if (!collection.legacyAssignmentRequired) {
      throw new BadRequestException('This collection is already assigned to a library');
    }
    await this.libraryService.verifyAccessLevel(user, dto.libraryId, 'editor');
    const incompatible = await this.collectionRepo.findIncompatibleMembershipBookIds(id, dto.libraryId);
    if (incompatible.length > 0 && !dto.confirmRemoveIncompatible) {
      throw new BadRequestException('Confirm removal of incompatible books before assigning this library');
    }
    await this.collectionRepo.assignLibrary(
      id,
      dto.libraryId,
      incompatible.map((row) => row.bookId),
    );
    this.announceChange(collection);
    const assigned = await this.getCollectionOrThrow(id);
    return this.hydrateForViewer(assigned, user);
  }

  async addBooks(id: number, dto: CollectionBooksDto, user: RequestUser) {
    const event = 'collection.add_books';
    const startedAt = Date.now();
    this.logger.log(
      `[${event}] [start] collectionId=${id} userId=${user.id} selectionMode=${this.getSelectionMode(dto)} requestedCount=${this.getRequestedCount(dto)} - add books started`,
    );
    try {
      const { collection, isPersonal } = await this.getOwnCollectionOrThrow(id, user);
      if (collection.libraryId == null) {
        throw new BadRequestException('Assign a library to this collection before adding books');
      }
      const selectedIds = await this.resolveSelectionBookIds(dto, user);
      const bookIds = isPersonal && selectedIds.length > 0 ? await this.selectPersonalBooks(collection, selectedIds, user) : selectedIds;
      const skippedBookCount = selectedIds.length - bookIds.length;
      if (!isPersonal && bookIds.length > 0) {
        const bookLibraryIds = await this.collectionRepo.findBookLibraryIds(bookIds);
        const foundIds = new Set(bookLibraryIds.map((row) => row.id));
        if (foundIds.size !== bookIds.length) {
          throw new BadRequestException('One or more books do not exist');
        }
        if (bookLibraryIds.some((row) => row.libraryId !== collection.libraryId)) {
          throw new BadRequestException('Cannot add books from a different library');
        }
      }
      if (bookIds.length > 0) {
        await this.collectionRepo.addBooks(id, bookIds);
        this.announceChange(collection);
      }
      this.logger.log(
        `[${event}] [end] collectionId=${id} durationMs=${Date.now() - startedAt} bookCount=${bookIds.length} skippedCount=${skippedBookCount} - add books completed`,
      );
      return { ...(await this.hydrateForViewer(collection, user)), skippedBookCount };
    } catch (error) {
      const { errorClass, errorMessage } = this.buildErrorLogFields(error);
      this.logger.warn(
        `[${event}] [fail] collectionId=${id} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${errorMessage}" - add books failed`,
      );
      throw error;
    }
  }

  /**
   * Providers spell a name their own way ("J. K. Rowling", "J.K. Rowling"). An item of an author or
   * series collection must name its source, and takes the library's spelling so it links to it.
   */
  private async withCollectionSource(collection: CollectionWithHierarchy, items: CreateMetadataOnlyBookDto[]): Promise<CreateMetadataOnlyBookDto[]> {
    if (collection.type === 'author' && collection.authorId != null) {
      const [author] = await this.collectionRepo.findAuthorById(collection.authorId);
      return items.map((item) => {
        const index = author ? item.authors.findIndex((name) => isSameName(name, author.name)) : -1;
        if (index < 0) throw new BadRequestException('Discovered books must include the collection author');
        return { ...item, authors: item.authors.map((name, position) => (position === index ? author!.name : name)) };
      });
    }
    if (collection.type === 'series' && collection.seriesId != null) {
      const [series] = await this.collectionRepo.findSeriesById(collection.seriesId);
      return items.map((item) => {
        if (!series || !item.series || !isSameName(item.series.name, series.name)) {
          throw new BadRequestException('Discovered books must belong to the collection series');
        }
        return { ...item, series: { ...item.series, name: series.name } };
      });
    }
    return items;
  }

  /** The books of a library that each given book may already be, so a reader can choose before anything is added. */
  async matchBooks(dto: MatchBooksDto, user: RequestUser): Promise<LibraryBookMatches[]> {
    await this.libraryService.verifyAccessLevel(user, dto.libraryId, 'editor');
    if (!this.metadataOnlyBookService) throw new BadRequestException('Metadata-only book creation is unavailable');
    const results = await this.metadataOnlyBookService.findIdentityMatches(
      dto.items.map((item) => ({ ...item, libraryId: dto.libraryId })),
      { contentFilters: requesterContentFilters(user) },
    );
    return results.map(({ matches }) => ({
      matches: [...matches].sort((left, right) => Number(right.confirmed) - Number(left.confirmed)).slice(0, MAX_MATCHES_PER_BOOK),
    }));
  }

  async addDiscoveredBooks(id: number, dto: DiscoverBooksDto, user: RequestUser) {
    const collection = await this.getWritableCollectionOrThrow(id, user);
    if (collection.libraryId == null) {
      throw new BadRequestException('Assign a library to this collection before adding discovered books');
    }
    if (collection.type === 'author' && (dto.authorId == null || dto.authorId !== collection.authorId)) {
      throw new BadRequestException('Discovered books must belong to the collection author');
    }
    if (collection.type === 'series' && (dto.seriesId == null || dto.seriesId !== collection.seriesId)) {
      throw new BadRequestException('Discovered books must belong to the collection series');
    }
    if (dto.libraryId != null && dto.libraryId !== collection.libraryId) {
      throw new BadRequestException('Discovered books must belong to the collection library');
    }
    if (dto.items != null && dto.bookIds != null) {
      throw new BadRequestException('Submit discovered book items or book ids, not both');
    }

    if (dto.bookIds) {
      const bookIds = [...new Set(dto.bookIds)];
      const libraryRows = await this.collectionRepo.findBookLibraryIds(bookIds, await this.buildViewerBookWhere(user));
      if (libraryRows.length !== bookIds.length || libraryRows.some((row) => row.libraryId !== collection.libraryId)) {
        throw new BadRequestException('Discovered books must belong to the collection library');
      }

      if (collection.type === 'author' && collection.authorId != null) {
        const sourceRows = await this.collectionRepo.findAuthorBookIdsForBooks(collection.authorId, collection.libraryId, bookIds);
        if (sourceRows.length !== bookIds.length) throw new BadRequestException('Discovered books must belong to the collection author');
      }
      if (collection.type === 'series' && collection.seriesId != null) {
        const sourceRows = await this.collectionRepo.findSeriesBookIdsForBooks(collection.seriesId, collection.libraryId, bookIds);
        if (sourceRows.length !== bookIds.length) throw new BadRequestException('Discovered books must belong to the collection series');
      }

      const membershipWrites = await this.collectionRepo.addBooks(id, bookIds);
      if (membershipWrites.length > 0) this.announceChange(collection);
      const added = membershipWrites.length;
      const alreadyInCollection = bookIds.length - added;
      return {
        selected: bookIds.length,
        processed: bookIds.length,
        added: 0,
        reused: added,
        newlyCreated: 0,
        existingReused: added,
        alreadyInCollection,
        skipped: 0,
        failed: 0,
        ambiguous: 0,
        requiringManualReview: 0,
        total: bookIds.length,
        bookIds,
      };
    }

    if (!dto.items?.length) throw new BadRequestException('At least one discovered book is required');
    if (!this.metadataOnlyBookService) {
      throw new BadRequestException('Metadata-only book creation is unavailable');
    }

    const sourced = await this.withCollectionSource(collection, dto.items);
    const items = sourced.map((item) => ({ ...item, libraryId: collection.libraryId! }));
    let summaries = await this.metadataOnlyBookService.createBatch(items, user);
    const resolvedBookIds = [...new Set(summaries.filter((summary) => summary.bookId > 0).map((summary) => summary.bookId))];
    if (collection.type === 'author' && collection.authorId != null && resolvedBookIds.length > 0) {
      const sourceRows = await this.collectionRepo.findAuthorBookIdsForBooks(collection.authorId, collection.libraryId, resolvedBookIds);
      const sourceBookIds = new Set(sourceRows.map((row) => row.bookId));
      summaries = summaries.map((summary) =>
        summary.bookId > 0 && !sourceBookIds.has(summary.bookId) ? { bookId: 0, outcome: 'ambiguous' as const } : summary,
      );
    }
    if (collection.type === 'series' && collection.seriesId != null && resolvedBookIds.length > 0) {
      const sourceRows = await this.collectionRepo.findSeriesBookIdsForBooks(collection.seriesId, collection.libraryId, resolvedBookIds);
      const sourceBookIds = new Set(sourceRows.map((row) => row.bookId));
      summaries = summaries.map((summary) =>
        summary.bookId > 0 && !sourceBookIds.has(summary.bookId) ? { bookId: 0, outcome: 'ambiguous' as const } : summary,
      );
    }
    const bookIds = [...new Set(summaries.filter((summary) => summary.bookId > 0).map((summary) => summary.bookId))];
    const seenBookIds = new Set<number>();
    let duplicateResolvedCount = 0;
    for (const summary of summaries) {
      if (summary.bookId <= 0) continue;
      if (seenBookIds.has(summary.bookId)) duplicateResolvedCount += 1;
      else seenBookIds.add(summary.bookId);
    }
    const membershipWrites = bookIds.length > 0 ? await this.collectionRepo.addBooks(id, bookIds) : [];
    const insertedBookIds = new Set(membershipWrites.map((row) => row.bookId));
    const createdBookIds = new Set(summaries.filter((summary) => summary.bookId > 0 && summary.outcome === 'added').map((summary) => summary.bookId));
    const added = [...insertedBookIds].filter((bookId) => createdBookIds.has(bookId)).length;
    const reused = [...insertedBookIds].filter((bookId) => !createdBookIds.has(bookId)).length;
    const skipped = summaries.filter((summary) => summary.outcome === 'skipped').length + duplicateResolvedCount;
    const failed = summaries.filter((summary) => summary.outcome === 'failed').length;
    const ambiguous = summaries.filter((summary) => summary.outcome === 'ambiguous').length;
    const alreadyInCollection = bookIds.filter((bookId) => !insertedBookIds.has(bookId)).length;
    if (membershipWrites.length > 0) this.announceChange(collection);
    return {
      selected: items.length,
      processed: summaries.length,
      added,
      reused,
      newlyCreated: added,
      existingReused: reused,
      alreadyInCollection,
      skipped,
      failed,
      ambiguous,
      requiringManualReview: ambiguous,
      total: items.length,
      bookIds,
      /** Positions in the request of the items that are not in the collection. */
      unresolvedItems: summaries.flatMap((summary, index) => (summary.bookId > 0 ? [] : [index])),
    };
  }

  async removeBooks(id: number, dto: CollectionBooksDto, user: RequestUser) {
    const event = 'collection.remove_books';
    const startedAt = Date.now();
    this.logger.log(
      `[${event}] [start] collectionId=${id} userId=${user.id} selectionMode=${this.getSelectionMode(dto)} requestedCount=${this.getRequestedCount(dto)} - remove books started`,
    );
    try {
      const { collection } = await this.getOwnCollectionOrThrow(id, user);
      const bookIds = await this.resolveSelectionBookIds(dto, user);
      if (bookIds.length > 0) {
        await this.collectionRepo.removeBooks(id, bookIds);
        this.announceChange(collection);
      }
      this.logger.log(
        `[${event}] [end] collectionId=${id} durationMs=${Date.now() - startedAt} bookCount=${bookIds.length} - remove books completed`,
      );
      return this.hydrateForViewer(collection, user);
    } catch (error) {
      const { errorClass, errorMessage } = this.buildErrorLogFields(error);
      this.logger.warn(
        `[${event}] [fail] collectionId=${id} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${errorMessage}" - remove books failed`,
      );
      throw error;
    }
  }

  async getSourceBookIds(id: number, user: RequestUser): Promise<number[]> {
    const collection = await this.getReadableCollectionOrThrow(id, user);
    if (collection.libraryId == null) return [];
    const visibleBooksWhere = await this.buildViewerBookWhere(user);
    if (collection.type === 'author' && collection.authorId != null) {
      const rows = await this.collectionRepo.findAuthorBookIds(collection.authorId, collection.libraryId, visibleBooksWhere);
      return rows.map((row) => row.bookId);
    }
    if (collection.type === 'series' && collection.seriesId != null) {
      const rows = await this.collectionRepo.findSeriesBookIds(collection.seriesId, collection.libraryId, visibleBooksWhere);
      return rows.map((row) => row.bookId);
    }
    return [];
  }

  async getBooks(id: number, user: RequestUser, page: number, size: number, collapseSeries?: boolean, q?: string): Promise<BooksPage> {
    return this.queryBooks(id, user, {
      sort: [{ field: 'collectionOrder', dir: 'asc' }],
      pagination: { page, size },
      ...(collapseSeries ? { collapseSeries: true } : {}),
      ...(q?.trim() ? { q: q.trim() } : {}),
    });
  }

  async queryBooks(id: number, user: RequestUser, query: BookQuery): Promise<BooksPage> {
    const event = 'collection.query_books';
    const startedAt = Date.now();
    this.logger.log(
      `[${event}] [start] collectionId=${id} userId=${user.id} page=${query.pagination.page} size=${query.pagination.size} collapseSeries=${query.collapseSeries ?? false} hasSearch=${!!query.q?.trim()} - query collection books started`,
    );
    try {
      const where = await this.buildBooksWhere(id, user, query);
      const page = await this.bookService.executeBooksQuery(user.id, where, query, { defaultCollectionId: id, viewer: user });

      this.logger.log(
        `[${event}] [end] collectionId=${id} durationMs=${Date.now() - startedAt} total=${page.total} itemCount=${page.items.length} - query collection books completed`,
      );
      return page;
    } catch (error) {
      const { errorClass, errorMessage } = this.buildErrorLogFields(error);
      this.logger.warn(
        `[${event}] [fail] collectionId=${id} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${errorMessage}" - query collection books failed`,
      );
      throw error;
    }
  }

  async queryJumpBuckets(id: number, user: RequestUser, query: JumpBucketsQuery): Promise<JumpBucketsResponse> {
    const where = await this.buildBooksWhere(id, user, query);
    const timeZone = resolveTimeZone((user.settings as { timezone?: unknown } | undefined)?.timezone, 'UTC');
    return this.bookService.executeJumpBucketsQuery(user.id, where, query, timeZone);
  }

  private async buildBooksWhere(id: number, user: RequestUser, query: BookQuery): Promise<SQL | undefined> {
    await this.getReadableCollectionOrThrow(id, user);
    const libraryIds = await this.libraryService.findAccessibleLibraryIds(user);
    const timeZone = resolveTimeZone((user.settings as { timezone?: unknown } | undefined)?.timezone, 'UTC');
    const filterWhere = this.queryBuilder.buildWhere(query.filter, {
      accessibleLibraryIds: libraryIds,
      userId: user.id,
      q: query.q,
      timeZone,
      contentFilters: user.isSuperuser ? undefined : user.contentFilters,
    });
    return and(filterWhere, this.collectionRepo.buildReadableMembershipWhere(id, user.id, user.isSuperuser));
  }
}
