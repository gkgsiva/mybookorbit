import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';

import type {
  HardcoverBucketFile,
  HardcoverBucketSuggestion,
  HardcoverFolderFilesPage,
  HardcoverLibraryJobStatus,
  HardcoverMatchedPage,
  HardcoverUnmatchedPage,
} from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { CloudBucketLinkService, type BucketBookObject } from '../cloud-storage/cloud-bucket-link.service';
import { HardcoverLibraryJobs, type JobHandle } from './hardcover-library-jobs';
import { HardcoverLibraryRepository } from './hardcover-library.repository';
import { LibraryAppLinksRepository, type LibraryAppFile } from './library-app-links.repository';
import { BucketWordIndex, fileStem, normalizeWords, sameBook, wordSet } from './match-text';

const SUGGESTIONS_PER_BOOK = 3;
const SEARCH_LIMIT = 30;
const AUTO_PAGE = 500;
const DEFAULT_MIN_SCORE = 90;
/** The best file must beat the runner-up by this much for an automatic match. */
const AUTO_MARGIN = 5;
const MAX_FOLDER_FILES = 2000;

interface MatchTask {
  bookId: number;
  objectKey: string;
  replace?: boolean;
}

export interface FolderCollectionTarget {
  collectionId: number;
  collectionName: string;
  objectKeys: string[];
}

interface MatchRun {
  queue: MatchTask[];
  job: JobHandle;
  total: number;
  failed: number;
}

export function describeFile(object: BucketBookObject): HardcoverBucketFile {
  const parts = object.key.split('/');
  return { key: object.key, name: parts.at(-1) ?? object.key, folder: parts.slice(0, -1).join('/'), sizeBytes: object.size };
}

/** The Library app's own file for the book comes first, marked as such. */
function withLibraryAppFile(file: LibraryAppFile | undefined, suggestions: HardcoverBucketSuggestion[]): HardcoverBucketSuggestion[] {
  if (!file) return suggestions;
  const own: HardcoverBucketSuggestion = { ...describeFile({ key: file.key, size: file.size }), score: 100, fromLibraryApp: true };
  return [own, ...suggestions.filter((s) => s.key !== file.key)].slice(0, SUGGESTIONS_PER_BOOK);
}

/** Links bucket files to the books of a Hardcover library: suggestions, search, and a queue of matches. */
@Injectable()
export class HardcoverLibraryMatchService {
  private readonly logger = new Logger(HardcoverLibraryMatchService.name);
  private readonly runs = new Map<number, MatchRun>();
  private readonly indexes = new Map<string, { objects: BucketBookObject[]; index: BucketWordIndex }>();

  constructor(
    private readonly repo: HardcoverLibraryRepository,
    private readonly bucket: CloudBucketLinkService,
    private readonly jobs: HardcoverLibraryJobs,
    private readonly libraryApp: LibraryAppLinksRepository,
    private readonly books: BookService,
  ) {}

  status(libraryId: number): HardcoverLibraryJobStatus {
    return this.jobs.status(libraryId, 'match');
  }

  private async indexFor(prefix: string, fresh = false): Promise<{ objects: BucketBookObject[]; index: BucketWordIndex }> {
    const objects = await this.bucket.listBookObjects(prefix, { fresh });
    const cached = this.indexes.get(prefix);
    if (cached && cached.objects.length === objects.length && cached.objects.every((o, i) => o.key === objects[i].key)) return cached;
    const built = { objects, index: new BucketWordIndex(objects.map((o) => o.key)) };
    this.indexes.set(prefix, built);
    return built;
  }

  async unmatched(libraryId: number, bucketPrefix: string, page: number, size: number, q?: string): Promise<HardcoverUnmatchedPage> {
    const { rows, total } = await this.repo.unmatchedPage(libraryId, page, size, q);
    const indexed = this.bucket.enabled() ? await this.indexFor(bucketPrefix) : null;
    const sizes = new Map(indexed?.objects.map((o) => [o.key, o.size]) ?? []);
    const appFiles = this.bucket.enabled() ? await this.libraryApp.filesFor(rows.map((row) => row.hardcoverBookId)) : new Map();
    return {
      page,
      size,
      total,
      items: rows.map((row) => ({
        bookId: row.bookId,
        hardcoverBookId: row.hardcoverBookId,
        title: row.title,
        authors: row.authors,
        seriesName: row.seriesName,
        seriesPosition: row.seriesPosition,
        matchError: row.matchError,
        suggestions: withLibraryAppFile(
          appFiles.get(row.hardcoverBookId),
          (indexed?.index.best({ title: row.title, authors: row.authors }, SUGGESTIONS_PER_BOOK) ?? []).map((s): HardcoverBucketSuggestion => ({
            ...describeFile({ key: s.key, size: sizes.get(s.key) ?? 0 }),
            score: s.score,
          })),
        ),
      })),
    };
  }

  /** Bucket files whose path holds every word of the query. */
  async searchFiles(bucketPrefix: string, q: string): Promise<HardcoverBucketFile[]> {
    const wanted = normalizeWords(q).split(' ').filter(Boolean);
    if (wanted.length === 0) return [];
    const { objects } = await this.indexFor(bucketPrefix);
    const out: HardcoverBucketFile[] = [];
    for (const object of objects) {
      const words = wordSet(`${object.key.split('/').slice(0, -1).join(' ')} ${fileStem(object.key)}`);
      if (wanted.every((w) => [...words].some((x) => x.startsWith(w)))) out.push(describeFile(object));
      if (out.length >= SEARCH_LIMIT) break;
    }
    return out;
  }

  async matched(libraryId: number, page: number, size: number, q?: string): Promise<HardcoverMatchedPage> {
    const { rows, total } = await this.repo.matchedPage(libraryId, page, size, q);
    return {
      page,
      size,
      total,
      items: rows.map((row) => ({
        bookId: row.bookId,
        hardcoverBookId: row.hardcoverBookId,
        title: row.title,
        authors: row.authors,
        seriesName: row.seriesName,
        seriesPosition: row.seriesPosition,
        objectKey: row.matchedObjectKey,
        matchedAt: row.matchedAt?.toISOString() ?? null,
      })),
    };
  }

  /** Takes the bucket file off a matched book. The file stays in the bucket and can be matched again. */
  async unmatch(libraryId: number, bookId: number, user: RequestUser): Promise<void> {
    const book = await this.repo.findBook(bookId);
    if (!book || book.libraryId !== libraryId) throw new NotFoundException(`Book ${bookId} is not in this Hardcover library`);
    if (this.runs.get(libraryId)?.queue.some((task) => task.bookId === bookId)) throw new ConflictException('This book is waiting to be matched');
    const { remaining } = await this.bucket.detachFromBook(bookId, user);
    if (remaining === 0) await this.repo.clearMatch(bookId);
    else await this.repo.recordUnmatch(bookId);
  }

  /** Every book file under a bucket folder (or only directly in it), with whether each is already linked to a book. */
  async folderFiles(prefix: string, direct = false): Promise<HardcoverFolderFilesPage> {
    const all = await this.bucket.listBookObjects(prefix, { includeLinked: true });
    const objects = direct ? all.filter((o) => !o.key.slice(prefix.length).includes('/')) : all;
    const listed = [...objects].sort((a, b) => a.key.localeCompare(b.key)).slice(0, MAX_FOLDER_FILES);
    const linked = await this.bucket.linkedBooks(listed.map((o) => o.key));
    return { files: listed.map((o) => ({ ...describeFile(o), linked: linked.has(o.key) })), truncated: objects.length > listed.length };
  }

  /** Checks that every key is a listed book file under the folder the keys share, and returns that folder. */
  async checkFolderKeys(objectKeys: string[]): Promise<string> {
    const folders = objectKeys.map((key) => key.slice(0, key.lastIndexOf('/') + 1));
    let folder = folders[0] ?? '';
    for (const other of folders) while (!other.startsWith(folder)) folder = folder.slice(0, folder.slice(0, -1).lastIndexOf('/') + 1);
    const listed = new Set((await this.bucket.listBookObjects(folder, { includeLinked: true, fresh: true })).map((o) => o.key));
    const unknown = objectKeys.find((key) => !listed.has(key));
    if (unknown) throw new BadRequestException(`Not a book file in the bucket: ${unknown}`);
    return folder;
  }

  /**
   * Fills a collection with the books of bucket files, in the order given. A file already linked
   * brings its book. A file that is clearly one of this library's books without a file is matched
   * to it. Any other file becomes a new book in this library.
   */
  fillCollectionFromFolder(libraryId: number, folderId: number, target: FolderCollectionTarget, user: RequestUser): HardcoverLibraryJobStatus {
    return this.jobs.start(libraryId, 'collection', (job) => this.fillCollection(libraryId, folderId, target, job, user));
  }

  private async fillCollection(
    libraryId: number,
    folderId: number,
    target: FolderCollectionTarget,
    job: JobHandle,
    user: RequestUser,
  ): Promise<string> {
    const event = 'hardcover_library.folder_collection';
    const startedAt = Date.now();
    const keys = [...new Set(target.objectKeys)];
    this.logger.log(
      `[${event}] [start] libraryId=${libraryId} collectionId=${target.collectionId} userId=${user.id} fileCount=${keys.length} - filling collection from folder`,
    );
    job.setTotal(keys.length);
    const counts = { linked: 0, matched: 0, created: 0, failed: 0 };
    try {
      const linked = await this.bucket.linkedBooks(keys);
      const free = keys.filter((key) => !linked.has(key));
      const picks = await this.pickMatches(libraryId, new BucketWordIndex(free), DEFAULT_MIN_SCORE);
      const pickByKey = new Map(picks.map((pick) => [pick.objectKey, pick.bookId]));
      for (const key of keys) {
        try {
          let bookId = linked.get(key);
          if (bookId !== undefined) counts.linked++;
          else if (pickByKey.has(key)) {
            bookId = pickByKey.get(key)!;
            await this.matchOne({ bookId, objectKey: key }, user);
            counts.matched++;
          } else {
            bookId = (await this.bucket.importAsBook(libraryId, folderId, key, user)).bookId;
            counts.created++;
          }
          await this.repo.addCollectionBooks(target.collectionId, [bookId]);
        } catch (err) {
          counts.failed++;
          this.logger.warn(
            `[${event}] [fail] libraryId=${libraryId} collectionId=${target.collectionId} key="${sanitizeLogValue(key)}" errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - file not added`,
          );
        }
        job.step(`Adding files to ${target.collectionName} (${counts.linked + counts.matched + counts.created + counts.failed} of ${keys.length})`);
      }
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} collectionId=${target.collectionId} durationMs=${Date.now() - startedAt} linkedCount=${counts.linked} matchedCount=${counts.matched} createdCount=${counts.created} failedCount=${counts.failed} - collection filled`,
      );
      const added = counts.linked + counts.matched + counts.created;
      const parts = [`Added ${added} books to ${target.collectionName}`];
      if (counts.matched > 0) parts.push(`${counts.matched} matched to Hardcover books`);
      if (counts.created > 0) parts.push(`${counts.created} new`);
      if (counts.failed > 0) parts.push(`${counts.failed} could not be added`);
      return `${parts.join(', ')}.`;
    } catch (err) {
      this.logger.error(
        `[${event}] [fail] libraryId=${libraryId} collectionId=${target.collectionId} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - filling collection failed`,
      );
      throw err;
    }
  }

  /** Queues one match. A run already going for the library takes it on; otherwise a new run starts. */
  async enqueue(libraryId: number, tasks: MatchTask[], user: RequestUser): Promise<HardcoverLibraryJobStatus> {
    for (const task of tasks) {
      const book = await this.repo.findBook(task.bookId);
      if (!book || book.libraryId !== libraryId) throw new BadRequestException(`Book ${task.bookId} is not in this Hardcover library`);
    }
    return this.queue(libraryId, tasks, user);
  }

  private queue(libraryId: number, tasks: MatchTask[], user: RequestUser): HardcoverLibraryJobStatus {
    const run = this.runs.get(libraryId);
    if (run) {
      const fresh = tasks.filter((t) => !run.queue.some((waiting) => waiting.bookId === t.bookId));
      run.queue.push(...fresh);
      run.total += fresh.length;
      run.job.setTotal(run.total);
      return this.status(libraryId);
    }
    if (tasks.length === 0) return this.status(libraryId);
    return this.jobs.start(libraryId, 'match', (job) => this.work(libraryId, tasks, job, user));
  }

  private async work(libraryId: number, tasks: MatchTask[], job: JobHandle, user: RequestUser): Promise<string> {
    const event = 'hardcover_library.match_run';
    const startedAt = Date.now();
    const run: MatchRun = { queue: [...tasks], job, total: tasks.length, failed: 0 };
    this.runs.set(libraryId, run);
    job.setTotal(run.total);
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user.id} queuedCount=${tasks.length} - matching started`);
    try {
      for (let task = run.queue.shift(); task; task = run.queue.shift()) {
        await this.matchOne(task, user).catch(() => run.failed++);
        job.step(`Matching books (${run.total - run.queue.length} of ${run.total})`);
      }
      const matched = run.total - run.failed;
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} durationMs=${Date.now() - startedAt} matchedCount=${matched} failedCount=${run.failed} - matching completed`,
      );
      return run.failed > 0 ? `Matched ${matched} books. ${run.failed} could not be matched.` : `Matched ${matched} books.`;
    } finally {
      this.runs.delete(libraryId);
    }
  }

  private async matchOne(task: MatchTask, user: RequestUser): Promise<void> {
    const book = await this.repo.findBook(task.bookId);
    if (!book) return;
    if (book.status !== 'missing' && !task.replace) return;
    if (book.status !== 'missing' && book.matchedObjectKey === task.objectKey) return;
    try {
      const { fileId, releasedFromBookId } = await this.bucket.attachToBook(task.bookId, task.objectKey, user, { takeOver: true });
      if (book.status !== 'missing') await this.bucket.detachFromBook(task.bookId, user, { except: [fileId] });
      await this.repo.recordMatch(task.bookId, { objectKey: task.objectKey });
      if (releasedFromBookId !== null) await this.removeEmptiedBook(releasedFromBookId, user);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.repo.recordMatch(task.bookId, { error: message });
      this.logger.warn(
        `[hardcover_library.match] [fail] bookId=${task.bookId} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message)}" - match failed`,
      );
      throw err;
    }
  }

  /**
   * The file a match took came from another book, such as one a bucket import made. That book is
   * removed once it has no file left, unless it is a Hardcover book waiting for a file of its own.
   */
  private async removeEmptiedBook(bookId: number, user: RequestUser): Promise<void> {
    if (await this.repo.findBook(bookId)) return;
    if (await this.repo.markMissingIfEmpty(bookId)) await this.books.deleteMissingBookRecords([bookId], user);
  }

  /**
   * Picks a file for every book without one whose best file is clearly right: it scores at least
   * minScore and beats the best file of any other name. Among formats of one file, EPUB wins. A file
   * is never given to two books. Returns how many were queued.
   */
  async autoMatch(libraryId: number, bucketPrefix: string, minScore: number | undefined, user: RequestUser): Promise<{ queued: number }> {
    const event = 'hardcover_library.auto_match';
    const startedAt = Date.now();
    const threshold = minScore ?? DEFAULT_MIN_SCORE;
    const { index } = await this.indexFor(bucketPrefix, true);
    const tasks = await this.pickMatches(libraryId, index, threshold);
    this.logger.log(
      `[${event}] [end] libraryId=${libraryId} minScore=${threshold} durationMs=${Date.now() - startedAt} queuedCount=${tasks.length} - automatic matches chosen`,
    );
    this.queue(libraryId, tasks, user);
    return { queued: tasks.length };
  }

  private async pickMatches(libraryId: number, index: BucketWordIndex, threshold: number): Promise<MatchTask[]> {
    const picks = new Map<string, MatchTask>();
    /** Files the Library app itself filed under the book: no guessing involved. */
    const sure = new Map<string, MatchTask>();
    const contested = new Set<string>();
    for (let after = 0; ;) {
      const rows = await this.repo.unmatchedAfter(libraryId, after, AUTO_PAGE);
      if (rows.length === 0) break;
      const appFiles = await this.libraryApp.filesFor(rows.map((row) => row.hardcoverBookId));
      const linked = await this.bucket.linkedBooks([...appFiles.values()].map((f) => f.key));
      const heldByHardcover = await this.repo.hardcoverBookIds([...linked.values()]);
      for (const row of rows) {
        const appFile = appFiles.get(row.hardcoverBookId);
        const holder = appFile ? linked.get(appFile.key) : undefined;
        if (appFile && (holder === undefined || !heldByHardcover.has(holder))) {
          sure.set(appFile.key, { bookId: row.bookId, objectKey: appFile.key });
          continue;
        }
        if (row.matchError) continue;
        const top = index.best({ title: row.title, authors: row.authors }, 6);
        const best = top[0];
        // Another format of the same file is no rival: the best format already sorts first.
        const rival = top.find((s) => best && !sameBook(s.key, best.key));
        if (!best || best.score < threshold || (rival && best.score - rival.score < AUTO_MARGIN)) continue;
        if (picks.has(best.key) || contested.has(best.key)) {
          picks.delete(best.key);
          contested.add(best.key);
          continue;
        }
        picks.set(best.key, { bookId: row.bookId, objectKey: best.key });
      }
      after = rows.at(-1)!.id;
    }
    const sureBooks = new Set([...sure.values()].map((t) => t.bookId));
    return [...sure.values(), ...[...picks.values()].filter((t) => !sure.has(t.objectKey) && !sureBooks.has(t.bookId))];
  }
}
