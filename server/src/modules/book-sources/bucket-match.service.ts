import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import type { BooksWithoutFilePage, BucketCopyStatus, BucketFile, BucketFileSuggestion, BucketFolderPage, BucketMatchStatus } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BucketFilesService, type BucketObject } from '../cloud-storage/bucket-files.service';
import { LibraryService } from '../library/library.service';
import { BookSourcesAccess } from './book-sources-access.service';
import { BookSourcesRepository, type BookScope, type WantedBook } from './book-sources.repository';
import { BucketCopyQueue } from './bucket-copy-queue.service';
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
  private readonly indexes = new WeakMap<BucketObject[], BucketWordIndex>();

  constructor(
    private readonly repo: BookSourcesRepository,
    private readonly bucket: BucketFilesService,
    private readonly queue: BucketCopyQueue,
    private readonly access: BookSourcesAccess,
    private readonly libraries: LibraryService,
  ) {}

  private async index(fresh = false): Promise<BucketWordIndex> {
    const files = await this.bucket.all({ fresh });
    let index = this.indexes.get(files);
    if (!index) this.indexes.set(files, (index = new BucketWordIndex(files)));
    return index;
  }

  async scope(libraryId: number, user: RequestUser): Promise<BookScope> {
    await this.libraries.verifyAccess(user, libraryId);
    return { libraryId, contentFilters: user.isSuperuser ? undefined : user.contentFilters };
  }

  async browse(prefix = ''): Promise<BucketFolderPage> {
    const page = await this.bucket.browse(prefix);
    return { folders: page.folders, files: page.files.map(describeBucketFile), truncated: page.truncated };
  }

  /** Files whose folder or name has a word starting with each word of the query. */
  async search(q: string): Promise<BucketFile[]> {
    const wanted = normalizeWords(q).split(' ').filter(Boolean);
    if (wanted.length === 0) return [];
    const found: BucketFile[] = [];
    for (const file of await this.bucket.all()) {
      const words = [...wordSet(file.key)];
      if (wanted.every((want) => words.some((word) => word.startsWith(want)))) found.push(describeBucketFile(file));
      if (found.length === SEARCH_LIMIT) break;
    }
    return found;
  }

  async suggestions(bookId: number, user: RequestUser): Promise<BucketFileSuggestion[]> {
    const book = await this.access.book(bookId, user);
    return (await this.index()).best(book, SUGGESTIONS).map(suggestion);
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

  async copyToBook(bookId: number, key: string, user: RequestUser): Promise<BucketCopyStatus> {
    const book = await this.access.book(bookId, user);
    this.access.assertMayAddFiles(user);
    if (!this.bucket.enabled() || !this.bucket.isForeignBook(key)) throw new BadRequestException('Not a book file in the bucket');
    this.queue.add(book.libraryId, [{ bookId, key }], user);
    return this.queue.bookStatus(bookId);
  }

  async copyStatus(bookId: number, user: RequestUser): Promise<BucketCopyStatus> {
    await this.access.book(bookId, user);
    return this.queue.bookStatus(bookId);
  }

  async matchStatus(libraryId: number, user: RequestUser): Promise<BucketMatchStatus> {
    await this.libraries.verifyAccess(user, libraryId);
    return this.queue.libraryStatus(libraryId);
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

  /** Queues every book without a file whose best file is clearly right. A file never goes to two books. */
  async matchLibrary(libraryId: number, user: RequestUser): Promise<{ queued: number }> {
    const scope = await this.scope(libraryId, user);
    this.access.assertMayAddFiles(user);
    const event = 'book_sources.match_library';
    const startedAt = Date.now();
    const { sole, contestedCount } = soleClaims(await this.clearClaims(scope));
    const tasks = sole.map(({ book, file }) => ({ bookId: book.bookId, key: file.key }));
    const queued = this.queue.add(libraryId, tasks, user);
    this.logger.log(
      `[${event}] [end] libraryId=${libraryId} userId=${user.id} durationMs=${Date.now() - startedAt} queuedCount=${queued} contestedCount=${contestedCount} - clear matches queued`,
    );
    return { queued };
  }
}
