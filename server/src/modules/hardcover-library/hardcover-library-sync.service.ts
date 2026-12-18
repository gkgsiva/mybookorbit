import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { join } from 'path';

import type { HardcoverLibraryInclude } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import type { UpdateBookMetadataDto } from '../book/dto/update-book-metadata.dto';
import { HC_STATUS, HardcoverLibraryApi, type HcBook } from './hardcover-library.api';
import type { JobHandle } from './hardcover-library-jobs';
import { HardcoverSeriesGapsService } from './hardcover-series-gaps.service';
import { HARDCOVER_COLLECTION_DESCRIPTION_PREFIX, HardcoverLibraryRepository, type ShelfInput } from './hardcover-library.repository';

const STATUS_NAMES: Record<number, string> = {
  [HC_STATUS.WANT_TO_READ]: 'Want to read',
  [HC_STATUS.READING]: 'Currently reading',
  [HC_STATUS.READ]: 'Read',
  [HC_STATUS.PAUSED]: 'Paused',
  [HC_STATUS.DNF]: 'Did not finish',
};
const MAX_SERIES_TOTAL = 10_000;
const MAX_SERIES_PER_BOOK = 3;

interface ShelfData extends ShelfInput {
  bookIds: number[];
  /** For a series: each book's place in it, in the order of bookIds. */
  positions?: number[];
}

export interface HardcoverSnapshot {
  username: string | null;
  shelves: ShelfData[];
  books: Map<number, HcBook>;
}

export interface SyncOutcome {
  created: number;
  updated: number;
  failed: number;
  removed: number;
  shelves: number;
}

/** A Hardcover series position as a BookOrbit series index ("3", "2.5"), or null when it is not one. */
export function seriesIndexOf(position: number | null): string | null {
  if (position === null || position < 0 || !Number.isFinite(position)) return null;
  return Number.isInteger(position) ? String(position) : String(Number(position.toFixed(2)));
}

function safeSegment(value: string, max: number): string {
  const cleaned = [...value]
    .map((ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('')
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '');
  return (cleaned || 'Unknown').slice(0, max).trim();
}

/** Where a book with no file lives until it is matched: <library folder>/<author>/<title> [hc<id>]. */
export function placeholderFolder(root: string, book: HcBook): string {
  return join(root, safeSegment(book.authors[0] ?? 'Unknown author', 80), `${safeSegment(book.title, 120)} [hc${book.id}]`);
}

export function metadataFor(book: HcBook): UpdateBookMetadataDto {
  const series = book.series.slice(0, MAX_SERIES_PER_BOOK).map((s) => ({
    seriesName: s.name,
    seriesIndex: seriesIndexOf(s.position),
    ...(s.count !== null && s.count >= 1 && s.count <= MAX_SERIES_TOTAL ? { expectedBookCount: s.count } : {}),
  }));
  const dto: UpdateBookMetadataDto = { title: book.title, hardcoverId: String(book.id) } as UpdateBookMetadataDto;
  if (book.authors.length > 0) dto.authors = book.authors;
  if (series.length > 0) dto.seriesMemberships = series;
  if (book.releaseYear !== null && book.releaseYear > 0 && book.releaseYear < 10_000) dto.publishedYear = book.releaseYear;
  if (book.pages !== null && book.pages > 0) dto.pageCount = Math.round(book.pages);
  if (book.description) dto.description = book.description;
  if (book.genres.length > 0) dto.genres = book.genres;
  if (book.moods.length > 0) dto.tags = book.moods;
  if (book.rating !== null && book.rating > 0 && book.rating <= 5) {
    dto.communityRatings = [
      {
        provider: 'hardcover',
        rating: Math.round(book.rating * 100) / 100,
        ratingCount: book.ratingsCount !== null ? Math.round(book.ratingsCount) : null,
      },
    ] as UpdateBookMetadataDto['communityRatings'];
  }
  return dto;
}

/** Changes whenever the details written for a book would change. */
export function detailsHashOf(dto: UpdateBookMetadataDto): string {
  return createHash('sha256').update(JSON.stringify(dto)).digest('hex');
}

/** Names to try for a shelf's collection, so one of the user's own collections is never taken over. */
export function collectionNames(shelf: ShelfInput): string[] {
  const kind = shelf.kind === 'series' ? 'series' : shelf.kind === 'list' ? 'list' : 'shelf';
  const names = [shelf.name, `${shelf.name} (${shelf.kind === 'series' ? 'series' : 'Hardcover'})`, `${shelf.name} (Hardcover ${kind})`];
  for (let n = 2; n <= 20; n++) names.push(`${shelf.name} (Hardcover ${kind} ${n})`);
  return names;
}

const COLLECTION_ICONS: Record<ShelfInput['kind'], string> = { list: 'ListChecks', series: 'Library', status: 'Bookmark' };

/**
 * Builds and refreshes a Hardcover library: every book of the chosen lists, shelves and series
 * becomes a BookOrbit book (with no file until it is matched), and every list, shelf and series a
 * collection in Hardcover's order. Reads from Hardcover only.
 */
@Injectable()
export class HardcoverLibrarySyncService {
  private readonly logger = new Logger(HardcoverLibrarySyncService.name);

  constructor(
    private readonly api: HardcoverLibraryApi,
    private readonly repo: HardcoverLibraryRepository,
    private readonly bookService: BookService,
    private readonly seriesGaps: HardcoverSeriesGapsService,
  ) {}

  /** Everything the library should hold, read from Hardcover. */
  async snapshot(token: string, include: HardcoverLibraryInclude, job?: JobHandle): Promise<HardcoverSnapshot> {
    const books = new Map<number, HcBook>();
    const shelves: ShelfData[] = [];
    const remember = (list: HcBook[]) => list.map((book) => (books.set(book.id, books.get(book.id) ?? book), book.id));

    job?.message('Reading your Hardcover lists');
    const me = await this.api.me(token);
    if (include.lists && me.lists.length > 0) {
      const listBooks = await this.api.listBooks(
        token,
        me.lists.map((l) => l.id),
      );
      me.lists.forEach((list, i) =>
        shelves.push({ kind: 'list', hardcoverId: list.id, name: list.name, position: i, bookIds: remember(listBooks.get(list.id) ?? []) }),
      );
    }

    const statuses = [
      ...(include.wantToRead ? [HC_STATUS.WANT_TO_READ] : []),
      ...(include.allShelves ? [HC_STATUS.READING, HC_STATUS.READ, HC_STATUS.PAUSED, HC_STATUS.DNF] : []),
    ];
    if (statuses.length > 0) {
      job?.message('Reading your Hardcover shelves');
      const onShelves = await this.api.statusBooks(token, statuses);
      statuses.forEach((status, i) =>
        shelves.push({
          kind: 'status',
          hardcoverId: status,
          name: STATUS_NAMES[status],
          position: i,
          bookIds: remember(onShelves.filter((entry) => entry.status === status).map((entry) => entry.book)),
        }),
      );
    }

    if (include.followedSeries || include.readSeries) {
      job?.message('Reading your Hardcover series');
      const series = await this.api.series(token);
      const wanted = [...(include.followedSeries ? series.followed : []), ...(include.readSeries ? series.read : [])];
      const seriesBooks = await this.api.seriesBooks(
        token,
        wanted.map((s) => s.id),
      );
      wanted.forEach((s, i) => {
        const list = seriesBooks.get(s.id);
        if (list && list.length > 0)
          shelves.push({
            kind: 'series',
            hardcoverId: s.id,
            name: s.name,
            position: i,
            bookIds: remember(list),
            positions: list.map((book, j) => book.series.find((ref) => ref.id === s.id)?.position ?? j + 1),
          });
      });
    }
    return { username: me.username, shelves, books };
  }

  async sync(libraryId: number, user: RequestUser, job: JobHandle): Promise<SyncOutcome> {
    const event = 'hardcover_library.sync';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user.id} - Hardcover library sync started`);
    try {
      const library = await this.repo.findLibrary(libraryId);
      const folder = await this.repo.firstFolder(libraryId);
      if (!library || !folder) throw new Error('This is not a Hardcover library');

      const snap = await this.snapshot(library.apiToken, library.include, job);
      await this.repo.updateLibrary(libraryId, { hardcoverUsername: snap.username });
      await this.seriesGaps.extendSnapshot(libraryId, library.apiToken, snap, job);

      const states = new Map((await this.repo.bookStates(libraryId)).map((s) => [s.hardcoverBookId, s]));
      const details = new Map([...snap.books.values()].map((book) => [book.id, metadataFor(book)]));
      const hashes = new Map([...details].map(([id, dto]) => [id, detailsHashOf(dto)]));
      const todo = [...snap.books.values()].filter((book) => {
        const state = states.get(book.id);
        return !state?.detailsApplied || state.detailsHash !== hashes.get(book.id);
      });
      job.setTotal(todo.length);
      let created = 0;
      let updated = 0;
      let failed = 0;
      for (const book of todo) {
        let state = states.get(book.id);
        if (!state) {
          const primary = book.series[0];
          const placeholder = await this.repo.createPlaceholder(libraryId, folder.id, {
            hardcoverBookId: book.id,
            folderPath: placeholderFolder(folder.path, book),
            title: book.title,
            authors: book.authors,
            seriesName: primary?.name ?? null,
            seriesPosition: seriesIndexOf(primary?.position ?? null),
          });
          created++;
          state = { ...placeholder, hardcoverBookId: book.id, detailsApplied: false, detailsHash: null, status: 'missing' };
          states.set(book.id, state);
        } else {
          updated++;
        }
        try {
          await this.bookService.updateMetadata(state.bookId, details.get(book.id)!, user);
          await this.repo.markDetailsApplied(state.id, hashes.get(book.id)!);
        } catch (err) {
          // Left for the next sync, which retries every book whose details were not written.
          failed++;
          this.logger.warn(
            `[${event}] [fail] libraryId=${libraryId} bookId=${state.bookId} hardcoverBookId=${book.id} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - writing Hardcover details failed`,
          );
        }
        job.step(`Adding books (${created + updated} of ${todo.length})`);
      }

      job.message('Reading your Hardcover reading statuses');
      await this.repo.setStatuses(libraryId, await this.api.statuses(library.apiToken));

      job.message('Removing books that left your Hardcover shelves');
      const stale = await this.repo.staleUnmatchedBookIds(libraryId, [...snap.books.keys()]);
      const removed = stale.length > 0 ? (await this.bookService.deleteMissingBookRecords(stale, user)).total : 0;

      job.message('Updating collections');
      const shelfRows = await this.repo.saveShelves(libraryId, snap.shelves);
      const bookIdOf = new Map((await this.repo.bookStates(libraryId)).map((s) => [s.hardcoverBookId, s.bookId]));
      for (const shelf of snap.shelves) {
        const row = shelfRows.find((r) => r.kind === shelf.kind && r.hardcoverId === shelf.hardcoverId);
        if (!row) continue;
        await this.repo.replaceShelfBooks(row.id, shelf.bookIds, shelf.positions);
        let collectionId = row.collectionId;
        if (collectionId === null || !(await this.repo.collectionExists(collectionId))) {
          collectionId = await this.repo.createCollection(
            library.userId,
            collectionNames(shelf),
            COLLECTION_ICONS[shelf.kind],
            `${HARDCOVER_COLLECTION_DESCRIPTION_PREFIX}${shelf.kind === 'series' ? 'series' : shelf.kind === 'list' ? 'list' : 'shelf'}). Refreshed on every Hardcover sync.`,
          );
          await this.repo.setShelfCollection(row.id, collectionId);
        }
        await this.repo.replaceCollectionBooks(
          collectionId,
          shelf.bookIds.map((id) => bookIdOf.get(id)).filter((id): id is number => id !== undefined),
        );
      }

      await this.repo.updateLibrary(libraryId, { lastSyncedAt: new Date(), lastSyncError: null });
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} durationMs=${Date.now() - startedAt} hardcoverBooks=${snap.books.size} createdCount=${created} updatedCount=${updated} failedCount=${failed} removedCount=${removed} shelfCount=${snap.shelves.length} - Hardcover library sync completed`,
      );
      return { created, updated, failed, removed, shelves: snap.shelves.length };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.repo.updateLibrary(libraryId, { lastSyncError: message.slice(0, 1000) }).catch(() => undefined);
      this.logger.warn(
        `[${event}] [fail] libraryId=${libraryId} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message)}" - Hardcover library sync failed`,
      );
      throw err;
    }
  }
}
