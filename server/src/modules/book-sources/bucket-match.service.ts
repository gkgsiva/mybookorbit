import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import type {
  BookFileStoreName,
  BooksWithoutFilePage,
  BucketCopyStatus,
  BucketFile,
  BucketFileSuggestion,
  BucketFolderPage,
  BucketMatchRun,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BucketFilesService, type BucketObject } from '../cloud-storage/bucket-files.service';
import { ServerFilesService } from '../cloud-storage/server-files.service';
import { LibraryService } from '../library/library.service';
import { isSurely } from './auto-match-check';
import { BookSourcesAccess } from './book-sources-access.service';
import { BookSourcesRepository, type BookScope, type WantedBook } from './book-sources.repository';
import { BucketCopyQueue } from './bucket-copy-queue.service';
import { BucketReadError, hasReadableDetails, readFileDetails } from './bucket-file-details';
import { formatOf } from './bucket-scan.service';
import type { BooksWithoutFileDto } from './dto/book-sources.dto';
import { BucketWordIndex, clearMatch, normalizeWords, wordSet, type ScoredFile } from './match-text';

/** A book without a file, and the one file whose name is clearly right for it. */
export interface ClearClaim {
  book: WantedBook;
  file: BucketObject;
}

const SUGGESTIONS = 3;
const CLEAR_CANDIDATES = 6;
const SEARCH_LIMIT = 30;
const BATCH = 500;
const READ_CONCURRENCY = 4;

export function describeBucketFile({ key, size }: BucketObject): BucketFile {
  const slash = key.lastIndexOf('/');
  return { key, name: key.slice(slash + 1), folder: key.slice(0, Math.max(slash, 0)), sizeBytes: size };
}

function suggestion(file: ScoredFile): BucketFileSuggestion {
  return { ...describeBucketFile(file), score: file.score };
}

/** Leaves out the files that more than one book claims: a file never goes to two books. */
export function soleClaims(claims: ClearClaim[]): { sole: ClearClaim[]; contestedCount: number } {
  const counts = new Map<string, number>();
  for (const { file } of claims) counts.set(file.key, (counts.get(file.key) ?? 0) + 1);
  return {
    sole: claims.filter(({ file }) => counts.get(file.key) === 1),
    contestedCount: [...counts.values()].filter((count) => count > 1).length,
  };
}

/** Finds the bucket files that belong to books without a file, and has them copied into the books' folders. */
@Injectable()
export class BucketMatchService {
  private readonly logger = new Logger(BucketMatchService.name);
  /** Checks under way, and the last one of a library when it found nothing to copy or failed. */
  private readonly checks = new Map<number, BucketMatchRun>();
  private readonly indexes = new WeakMap<BucketObject[], BucketWordIndex>();

  constructor(
    private readonly repo: BookSourcesRepository,
    private readonly bucket: BucketFilesService,
    private readonly queue: BucketCopyQueue,
    private readonly access: BookSourcesAccess,
    private readonly libraries: LibraryService,
    private readonly server: ServerFilesService,
  ) {}

  private files(store: BookFileStoreName) {
    return store === 'server' ? this.server : this.bucket;
  }

  private async index(fresh = false, store: BookFileStoreName = 'bucket'): Promise<BucketWordIndex> {
    const files = await this.files(store).all({ fresh });
    let index = this.indexes.get(files);
    if (!index) this.indexes.set(files, (index = new BucketWordIndex(files)));
    return index;
  }

  async scope(libraryId: number, user: RequestUser): Promise<BookScope> {
    await this.libraries.verifyAccess(user, libraryId);
    return { libraryId, contentFilters: user.isSuperuser ? undefined : user.contentFilters };
  }

  async browse(prefix = '', store: BookFileStoreName = 'bucket'): Promise<BucketFolderPage> {
    const page = await this.files(store).browse(prefix);
    return { folders: page.folders, files: page.files.map(describeBucketFile), truncated: page.truncated };
  }

  /** Files whose folder or name has a word starting with each word of the query. */
  async search(q: string, store: BookFileStoreName = 'bucket'): Promise<BucketFile[]> {
    const wanted = normalizeWords(q).split(' ').filter(Boolean);
    if (wanted.length === 0) return [];
    const found: BucketFile[] = [];
    for (const file of await this.files(store).all()) {
      const words = [...wordSet(file.key)];
      if (wanted.every((want) => words.some((word) => word.startsWith(want)))) found.push(describeBucketFile(file));
      if (found.length === SEARCH_LIMIT) break;
    }
    return found;
  }

  async suggestions(bookId: number, user: RequestUser, store: BookFileStoreName = 'bucket'): Promise<BucketFileSuggestion[]> {
    const book = await this.access.book(bookId, user);
    return (await this.index(false, store)).best(book, SUGGESTIONS).map(suggestion);
  }

  async booksWithoutFile(libraryId: number, { page, size, q }: BooksWithoutFileDto, user: RequestUser): Promise<BooksWithoutFilePage> {
    const { rows, total } = await this.repo.page(await this.scope(libraryId, user), page, size, q);
    const index = rows.length > 0 ? await this.index() : null;
    return {
      page,
      size,
      total,
      items: rows.map((book) => ({
        bookId: book.bookId,
        title: book.title,
        authors: book.authors,
        seriesName: book.seriesName,
        seriesIndex: book.seriesIndex,
        suggestions: (index?.best(book, SUGGESTIONS) ?? []).map(suggestion),
      })),
    };
  }

  async copyToBook(bookId: number, key: string, user: RequestUser, store: BookFileStoreName = 'bucket'): Promise<BucketCopyStatus> {
    const book = await this.access.book(bookId, user);
    this.access.assertMayAddFiles(user);
    const files = this.files(store);
    if (!files.enabled() || !files.isForeignBook(key))
      throw new BadRequestException(store === 'server' ? 'Not a book file on the server' : 'Not a book file in the bucket');
    this.queue.add(book.libraryId, [{ bookId, key, store }], user);
    return this.queue.bookStatus(bookId);
  }

  async copyStatus(bookId: number, user: RequestUser): Promise<BucketCopyStatus> {
    await this.access.book(bookId, user);
    return this.queue.bookStatus(bookId);
  }

  async matchStatus(libraryId: number, user: RequestUser): Promise<BucketMatchRun> {
    await this.libraries.verifyAccess(user, libraryId);
    return this.runStatus(libraryId);
  }

  private runStatus(libraryId: number): BucketMatchRun {
    const copying = this.queue.libraryStatus(libraryId);
    const check = this.checks.get(libraryId);
    return check && (check.running || !copying.running) ? { ...check } : { ...copying, checking: false, error: null };
  }

  /** Two books may claim the same file. */
  async clearClaims(scope: BookScope): Promise<ClearClaim[]> {
    const index = await this.index(true);
    const claims: ClearClaim[] = [];
    let after = 0;
    for (;;) {
      const books = await this.repo.after(scope, after, BATCH);
      if (books.length === 0) return claims;
      for (const book of books) {
        const file = clearMatch(index.best(book, CLEAR_CANDIDATES));
        if (file) claims.push({ book, file });
      }
      after = books.at(-1)!.bookId;
    }
  }

  /**
   * Keeps the claims whose file is surely the book, going by what is inside it. A file the store would
   * not give is left out this time. Two books may still want one file; then neither gets it.
   */
  async sureClaims(claims: ClearClaim[], onChecked?: () => void): Promise<{ sole: ClearClaim[]; contestedCount: number }> {
    const sure = await mapWithConcurrency(claims, READ_CONCURRENCY, async (claim) => {
      const kept = await this.isSure(claim);
      onChecked?.();
      return kept;
    });
    return soleClaims(claims.filter((_, i) => sure[i]));
  }

  private async isSure({ book, file: { key, size } }: ClearClaim): Promise<boolean> {
    const format = formatOf(key);
    if (!hasReadableDetails(format)) return isSurely(book, key, null);
    try {
      return isSurely(book, key, await readFileDetails(format, size, (start, end) => this.bucket.readRange(key, start, end)));
    } catch (err) {
      if (!(err instanceof BucketReadError)) throw err;
      this.logger.warn(
        `[book_sources.read_file] [fail] key="${sanitizeLogValue(key)}" errorClass=${err.name} error="${sanitizeLogValue(err.message)}" - bucket file not read`,
      );
      return false;
    }
  }

  /** Queues every book without a file whose best file is surely right. Runs on after the answer, because it reads each file. */
  async matchLibrary(libraryId: number, user: RequestUser): Promise<BucketMatchRun> {
    const scope = await this.scope(libraryId, user);
    this.access.assertMayAddFiles(user);
    if (!this.checks.get(libraryId)?.running) void this.runMatch(scope, user);
    return this.runStatus(libraryId);
  }

  private async runMatch(scope: BookScope, user: RequestUser): Promise<void> {
    const { libraryId } = scope;
    const event = 'book_sources.match_library';
    const startedAt = Date.now();
    const check: BucketMatchRun = { running: true, checking: true, total: 0, processed: 0, failed: 0, error: null };
    this.checks.set(libraryId, check);
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user.id} - matching bucket files`);
    try {
      const claims = await this.clearClaims(scope);
      check.total = claims.length;
      const { sole, contestedCount } = await this.sureClaims(claims, () => (check.processed += 1));
      const tasks = sole.map(({ book, file }) => ({ bookId: book.bookId, key: file.key }));
      const queued = this.queue.add(libraryId, tasks, user);
      if (queued > 0) this.checks.delete(libraryId);
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} userId=${user.id} durationMs=${Date.now() - startedAt} candidateCount=${claims.length} queuedCount=${queued} contestedCount=${contestedCount} - clear matches queued`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      check.error = message.slice(0, 300);
      this.logger.warn(
        `[${event}] [fail] libraryId=${libraryId} userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message)}" - matching bucket files failed`,
      );
    } finally {
      Object.assign(check, { running: false, checking: false, total: 0, processed: 0 });
    }
  }
}
