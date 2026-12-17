import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import type { HardcoverBucketFile, HardcoverBucketSuggestion, HardcoverLibraryJobStatus, HardcoverUnmatchedPage } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import { CloudBucketLinkService, type BucketBookObject } from '../cloud-storage/cloud-bucket-link.service';
import { HardcoverLibraryJobs, type JobHandle } from './hardcover-library-jobs';
import { HardcoverLibraryRepository } from './hardcover-library.repository';
import { BucketWordIndex, fileStem, normalizeWords, sameBook, wordSet } from './match-text';

const SUGGESTIONS_PER_BOOK = 3;
const SEARCH_LIMIT = 30;
const AUTO_PAGE = 500;
const DEFAULT_MIN_SCORE = 90;
/** The best file must beat the runner-up by this much for an automatic match. */
const AUTO_MARGIN = 5;

interface MatchTask {
  bookId: number;
  objectKey: string;
}

interface MatchRun {
  queue: MatchTask[];
  queued: Set<number>;
  job: JobHandle;
  total: number;
  failed: number;
}

export function describeFile(object: BucketBookObject): HardcoverBucketFile {
  const parts = object.key.split('/');
  return { key: object.key, name: parts.at(-1) ?? object.key, folder: parts.slice(0, -1).join('/'), sizeBytes: object.size };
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
        suggestions: (indexed?.index.best({ title: row.title, authors: row.authors }, SUGGESTIONS_PER_BOOK) ?? []).map(
          (s): HardcoverBucketSuggestion => ({ ...describeFile({ key: s.key, size: sizes.get(s.key) ?? 0 }), score: s.score }),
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

  /** Queues one match. A run already going for the library takes it on; otherwise a new run starts. */
  async enqueue(libraryId: number, bucketPrefix: string, tasks: MatchTask[], user: RequestUser): Promise<HardcoverLibraryJobStatus> {
    for (const task of tasks) {
      if (!task.objectKey.startsWith(bucketPrefix)) throw new BadRequestException('That file is outside the bucket folder of this library');
      const book = await this.repo.findBook(task.bookId);
      if (!book || book.libraryId !== libraryId) throw new BadRequestException(`Book ${task.bookId} is not in this Hardcover library`);
    }
    return this.queue(libraryId, tasks, user);
  }

  private queue(libraryId: number, tasks: MatchTask[], user: RequestUser): HardcoverLibraryJobStatus {
    const run = this.runs.get(libraryId);
    if (run) {
      const fresh = tasks.filter((t) => !run.queued.has(t.bookId));
      fresh.forEach((t) => run.queued.add(t.bookId));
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
    const run: MatchRun = { queue: [...tasks], queued: new Set(tasks.map((t) => t.bookId)), job, total: tasks.length, failed: 0 };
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
    if (!book || book.status !== 'missing') return;
    try {
      await this.bucket.attachToBook(task.bookId, task.objectKey, user);
      await this.repo.recordMatch(task.bookId, { objectKey: task.objectKey });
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
   * Picks a file for every book without one whose best file is clearly right: it scores at least
   * minScore and beats the best file of any other name. Among formats of one file, EPUB wins. A file
   * is never given to two books. Returns how many were queued.
   */
  async autoMatch(libraryId: number, bucketPrefix: string, minScore: number | undefined, user: RequestUser): Promise<{ queued: number }> {
    const event = 'hardcover_library.auto_match';
    const startedAt = Date.now();
    const threshold = minScore ?? DEFAULT_MIN_SCORE;
    const { index } = await this.indexFor(bucketPrefix, true);
    const picks = new Map<string, MatchTask & { score: number }>();
    const contested = new Set<string>();
    let scanned = 0;
    for (let after = 0; ;) {
      const rows = await this.repo.unmatchedAfter(libraryId, after, AUTO_PAGE);
      if (rows.length === 0) break;
      for (const row of rows) {
        scanned++;
        if (row.matchError) continue;
        const top = index.best({ title: row.title, authors: row.authors }, 6);
        const best = top[0];
        // Another format of the same file is no rival: the best format already sorts first.
        const rival = top.find((s) => best && !sameBook(s.key, best.key));
        if (!best || best.score < threshold || (rival && best.score - rival.score < AUTO_MARGIN)) continue;
        const taken = picks.get(best.key);
        if (taken || contested.has(best.key)) {
          picks.delete(best.key);
          contested.add(best.key);
          continue;
        }
        picks.set(best.key, { bookId: row.bookId, objectKey: best.key, score: best.score });
      }
      after = rows.at(-1)!.id;
    }
    const tasks = [...picks.values()].map(({ bookId, objectKey }) => ({ bookId, objectKey }));
    this.logger.log(
      `[${event}] [end] libraryId=${libraryId} minScore=${threshold} durationMs=${Date.now() - startedAt} scannedCount=${scanned} queuedCount=${tasks.length} contestedCount=${contested.size} - automatic matches chosen`,
    );
    this.queue(libraryId, tasks, user);
    return { queued: tasks.length };
  }
}
