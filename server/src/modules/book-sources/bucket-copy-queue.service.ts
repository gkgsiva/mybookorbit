import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createReadStream } from 'fs';

import type { BookFileStoreName, BucketCopyStatus, BucketMatchStatus } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BucketFilesService } from '../cloud-storage/bucket-files.service';
import { ServerFilesService } from '../cloud-storage/server-files.service';
import { UploadService } from '../upload/upload.service';
import { BucketBooksRepository } from './bucket-books.repository';

const MAX_REMEMBERED = 1000;

export interface CopyTask {
  bookId: number;
  key: string;
  /** Where the key is, when not in the bucket. */
  store?: BookFileStoreName;
  /** Asked when its turn comes, which can be long after it was queued. False leaves the book alone. */
  before?: () => Promise<boolean>;
  after?: (error: string | null) => Promise<void>;
}

interface QueuedTask extends CopyTask {
  user: RequestUser;
}

interface Run {
  queue: QueuedTask[];
  status: BucketMatchStatus;
  finished: Promise<void>;
}

const IDLE: BucketMatchStatus = { running: false, total: 0, processed: 0, failed: 0 };

/**
 * Copies files from the bucket or the book server into the folders of books, one at a time per library, because a large file can
 * take longer than one request may. Kept in memory: a restart drops what is waiting, and matching
 * again picks up the books that still have no file.
 */
@Injectable()
export class BucketCopyQueue {
  private readonly logger = new Logger(BucketCopyQueue.name);
  private readonly runs = new Map<number, Run>();
  private readonly books = new Map<number, BucketCopyStatus>();

  constructor(
    private readonly bucket: BucketFilesService,
    private readonly moduleRef: ModuleRef,
    private readonly uses: BucketBooksRepository,
    private readonly server: ServerFilesService,
  ) {}

  libraryStatus(libraryId: number): BucketMatchStatus {
    return { ...(this.runs.get(libraryId)?.status ?? IDLE) };
  }

  bookStatus(bookId: number): BucketCopyStatus {
    return { ...(this.books.get(bookId) ?? { state: 'idle', error: null }) };
  }

  private remember(bookId: number, status: BucketCopyStatus): void {
    this.books.delete(bookId);
    this.books.set(bookId, status);
    for (const [id, { state }] of this.books) {
      if (this.books.size <= MAX_REMEMBERED) break;
      if (state !== 'waiting') this.books.delete(id);
    }
  }

  /** Returns how many were added; a book already waiting is not queued twice. */
  add(libraryId: number, tasks: CopyTask[], user: RequestUser): number {
    const fresh = tasks.filter((task) => this.books.get(task.bookId)?.state !== 'waiting');
    if (fresh.length === 0) return 0;
    for (const task of fresh) this.remember(task.bookId, { state: 'waiting', error: null });
    const queued = fresh.map((task) => ({ ...task, user }));
    const current = this.runs.get(libraryId);
    if (current?.status.running) {
      current.queue.push(...queued);
      current.status.total += fresh.length;
      return fresh.length;
    }
    const status = { running: true, total: fresh.length, processed: 0, failed: 0 };
    const run: Run = { queue: queued, status, finished: Promise.resolve() };
    this.runs.set(libraryId, run);
    run.finished = this.work(libraryId, run, user);
    return fresh.length;
  }

  /** Resolves when nothing is waiting for this library any more. */
  async idle(libraryId: number): Promise<void> {
    await this.runs.get(libraryId)?.finished;
  }

  private async work(libraryId: number, run: Run, user: RequestUser): Promise<void> {
    const event = 'book_sources.copy_run';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user.id} queuedCount=${run.queue.length} - copying bucket files to books`);
    for (let task = run.queue.shift(); task; task = run.queue.shift()) {
      const outcome = await this.copy(task);
      if (outcome === 'skipped') {
        run.status.total -= 1;
        continue;
      }
      if (outcome === 'failed') run.status.failed += 1;
      run.status.processed += 1;
    }
    run.status.running = false;
    this.logger.log(
      `[${event}] [end] libraryId=${libraryId} durationMs=${Date.now() - startedAt} processedCount=${run.status.processed} failedCount=${run.status.failed} - bucket files copied`,
    );
  }

  private async copy({ bookId, key, store = 'bucket', user, before, after }: QueuedTask): Promise<'done' | 'failed' | 'skipped'> {
    try {
      if (before && !(await before())) {
        this.books.delete(bookId);
        return 'skipped';
      }
      const filename = key.slice(key.lastIndexOf('/') + 1);
      await (store === 'server' ? this.server : this.bucket).withLocalCopy(key, (path) =>
        this.moduleRef.get(UploadService, { strict: false }).addFileToBook(bookId, filename, createReadStream(path), user),
      );
      if (store === 'bucket') await this.uses.recordUse(key, bookId);
      await after?.(null);
      this.remember(bookId, { state: 'done', error: null });
      return 'done';
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.remember(bookId, { state: 'error', error: message.slice(0, 300) });
      this.logger.warn(
        `[book_sources.copy_file] [fail] bookId=${bookId} store=${store} key="${sanitizeLogValue(key)}" errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message)}" - file not added`,
      );
      await after?.(message.slice(0, 300)).catch(() => undefined);
      return 'failed';
    }
  }
}
