import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createReadStream } from 'fs';

import type { BucketBookChoice, BucketCreateOptions, BucketCreateStatus } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { computeFileHash } from '../../common/utils/file-hash.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { BucketFileRow } from '../../db/cloud-schema';
import { BookMetadataFetchOrchestratorService } from '../book-metadata-fetch/book-metadata-fetch-orchestrator.service';
import { BookService } from '../book/book.service';
import { MetadataOnlyBookService } from '../book/metadata-only-book.service';
import { BucketFilesService } from '../cloud-storage/bucket-files.service';
import { UploadProcessorService } from '../upload/upload-processor.service';
import { UploadService } from '../upload/upload.service';
import { BookSourcesAccess } from './book-sources-access.service';
import { BucketBookMatcher, newBookFrom } from './bucket-book-matcher.service';
import { BucketBooksRepository } from './bucket-books.repository';
import { formatOf } from './bucket-scan.service';

const CLEAR_BATCH = 50;
const IDLE: BucketCreateStatus = { running: false, total: 0, processed: 0, created: 0, attached: 0, present: 0, unsure: 0, failed: 0 };

type Outcome = 'created' | 'attached' | 'present' | 'unsure';

interface Job {
  libraryId: number;
  user: RequestUser;
  options: BucketCreateOptions;
}

interface Run {
  status: BucketCreateStatus;
  queue: { choice: BucketBookChoice; job: Job }[];
  /** Set while every clear book is being worked through, in the order of their ids. */
  everyClear: Job | null;
  waiting: Set<string>;
  stopped: boolean;
}

/** The best file, or with `allFormats` the best one of each format, among those the library takes. */
export function filesToAdd(files: BucketFileRow[], allowedFormats: string[], allFormats: boolean): BucketFileRow[] {
  const byFormat = new Map<string, BucketFileRow>();
  for (const file of files) {
    const format = formatOf(file.objectKey);
    if (allowedFormats.length > 0 && !allowedFormats.includes(format)) continue;
    if (!byFormat.has(format)) byFormat.set(format, file);
  }
  return [...byFormat.values()].slice(0, allFormats ? undefined : 1);
}

/**
 * Makes a book from each approved bucket file: one at a time per library, because every file is
 * downloaded and copied. Kept in memory; a restart drops what is waiting, and approving again goes on
 * with the books that are not in the library yet.
 */
@Injectable()
export class BucketBookCreator {
  private readonly logger = new Logger(BucketBookCreator.name);
  private readonly runs = new Map<number, Run>();

  constructor(
    private readonly bucket: BucketFilesService,
    private readonly repo: BucketBooksRepository,
    private readonly matcher: BucketBookMatcher,
    private readonly access: BookSourcesAccess,
    private readonly books: BookService,
    private readonly newBooks: MetadataOnlyBookService,
    private readonly moduleRef: ModuleRef,
  ) {}

  status(libraryId: number): BucketCreateStatus {
    return { ...(this.runs.get(libraryId)?.status ?? IDLE) };
  }

  stop(libraryId: number): void {
    const run = this.runs.get(libraryId);
    if (run?.status.running) run.stopped = true;
  }

  add(choices: BucketBookChoice[], job: Job): BucketCreateStatus {
    const run = this.runFor(job.libraryId);
    for (const choice of choices) {
      if (run.waiting.has(choice.workId)) continue;
      run.waiting.add(choice.workId);
      run.queue.push({ choice, job });
      run.status.total += 1;
    }
    this.go(job.libraryId, run);
    return this.status(job.libraryId);
  }

  addEveryClear(count: number, job: Job): BucketCreateStatus {
    const run = this.runFor(job.libraryId);
    if (!run.everyClear && count > 0) {
      run.everyClear = job;
      run.status.total += count;
    }
    this.go(job.libraryId, run);
    return this.status(job.libraryId);
  }

  private runFor(libraryId: number): Run {
    const current = this.runs.get(libraryId);
    if (current?.status.running && !current.stopped) return current;
    const run: Run = { status: { ...IDLE }, queue: [], everyClear: null, waiting: new Set(), stopped: false };
    this.runs.set(libraryId, run);
    return run;
  }

  private go(libraryId: number, run: Run): void {
    if (run.status.running || run.status.total === 0) return;
    run.status.running = true;
    void this.work(libraryId, run);
  }

  private async work(libraryId: number, run: Run): Promise<void> {
    const event = 'book_sources.create_books';
    const startedAt = Date.now();
    const { status } = run;
    this.logger.log(`[${event}] [start] libraryId=${libraryId} total=${status.total} - making books from bucket files`);
    try {
      while (!run.stopped && (run.queue.length > 0 || run.everyClear)) {
        for (let next = run.queue.shift(); next && !run.stopped; next = run.queue.shift()) {
          await this.handle(next.choice, next.job, status);
          run.waiting.delete(next.choice.workId);
        }
        if (run.everyClear) await this.workThroughClear(run, run.everyClear);
      }
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} durationMs=${Date.now() - startedAt} created=${status.created} attached=${status.attached} present=${status.present} unsure=${status.unsure} failed=${status.failed} stopped=${run.stopped} - books made from bucket files`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `[${event}] [fail] libraryId=${libraryId} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message)}" - making books from bucket files stopped`,
      );
    } finally {
      status.running = false;
    }
  }

  private async workThroughClear(run: Run, job: Job): Promise<void> {
    for (let after = ''; ;) {
      const workIds = await this.repo.clearWorksAfter(job.libraryId, after, CLEAR_BATCH);
      if (workIds.length === 0) break;
      for (const workId of workIds) {
        if (run.stopped) return;
        await this.handle({ workId }, job, run.status);
      }
      after = workIds.at(-1)!;
    }
    run.everyClear = null;
  }

  private async handle(choice: BucketBookChoice, job: Job, status: BucketCreateStatus): Promise<void> {
    try {
      status[await this.make(choice, job)] += 1;
      await this.repo.setError(choice.workId, null);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      status.failed += 1;
      this.logger.warn(
        `[book_sources.create_book] [fail] libraryId=${job.libraryId} userId=${job.user.id} workId=${choice.workId} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message)}" - no book made from the bucket file`,
      );
      await this.repo.setError(choice.workId, message.slice(0, 300)).catch(() => undefined);
    }
    status.processed += 1;
  }

  private async make(choice: BucketBookChoice, job: Job): Promise<Outcome> {
    const { libraryId, user, options } = job;
    const all = (await this.repo.filesOf([choice.workId])).get(choice.workId) ?? [];
    if (all.length === 0) throw new Error('The file is no longer in the bucket');
    const files = filesToAdd(all, await this.repo.allowedFormats(libraryId), options.allFormats);
    if (files.length === 0) throw new Error('The library does not accept this format');
    const lead = all[0];

    let bookId = choice.bookId ?? null;
    if (bookId !== null) {
      const book = await this.access.book(bookId, user);
      if (book.libraryId !== libraryId) throw new Error('The chosen book is in another library');
    } else if (!choice.separate) {
      const [{ state, matches }] = await this.matcher.match(libraryId, [lead], user);
      if (state === 'similar') return 'unsure';
      if (state === 'withFile') {
        await this.repo.recordUse(lead.objectKey, matches[0].bookId);
        return 'present';
      }
      if (state === 'withoutFile') bookId = matches[0].bookId;
    }

    const first = await this.addFirstFile(files[0], lead, bookId, job);
    if (first.outcome !== 'present') for (const file of files.slice(1)) await this.addAnotherFormat(file, first.bookId, user);
    return first.outcome;
  }

  private async addFirstFile(
    file: BucketFileRow,
    details: BucketFileRow,
    existing: number | null,
    job: Job,
  ): Promise<{ bookId: number; outcome: Outcome }> {
    return this.bucket.withLocalCopy(file.objectKey, async (path) => {
      const duplicate = await this.repo.bookWithFile(job.libraryId, await computeFileHash(path));
      if (duplicate !== null) {
        await this.repo.recordUse(file.objectKey, duplicate);
        return { bookId: duplicate, outcome: 'present' as const };
      }
      if (existing !== null) {
        await this.addFile(existing, file.objectKey, path, job.user);
        return { bookId: existing, outcome: 'attached' as const };
      }

      const { bookId, outcome } = await this.newBooks.create({ ...newBookFrom(job.libraryId, details), separateBook: true }, job.user);
      let added: { absolutePath: string };
      try {
        added = await this.addFile(bookId, file.objectKey, path, job.user);
      } catch (error) {
        if (outcome === 'added') await this.books.deleteBooks([bookId], job.user);
        throw error;
      }
      if (outcome !== 'added') return { bookId, outcome: 'attached' as const };
      await this.fillDetails(bookId, details, added.absolutePath, formatOf(file.objectKey), job);
      return { bookId, outcome: 'created' as const };
    });
  }

  private async addFile(bookId: number, key: string, path: string, user: RequestUser): Promise<{ absolutePath: string }> {
    const name = key.slice(key.lastIndexOf('/') + 1);
    const added = await this.moduleRef.get(UploadService, { strict: false }).addFileToBook(bookId, name, createReadStream(path), user);
    await this.repo.recordUse(key, bookId);
    return added;
  }

  private async addAnotherFormat(file: BucketFileRow, bookId: number, user: RequestUser): Promise<void> {
    try {
      await this.bucket.withLocalCopy(file.objectKey, (path) => this.addFile(bookId, file.objectKey, path, user));
    } catch (err) {
      this.logger.warn(
        `[book_sources.add_format] [fail] bookId=${bookId} key="${sanitizeLogValue(file.objectKey)}" errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - other format not added`,
      );
    }
  }

  /** Reads everything the file says about the book, then puts back the title, authors and series that were approved. */
  private async fillDetails(bookId: number, approved: BucketFileRow, path: string, format: string, { libraryId, user, options }: Job): Promise<void> {
    try {
      await this.moduleRef.get(UploadProcessorService, { strict: false }).extractMetadata(bookId, path, format);
      const stored = await this.repo.bookDetails(bookId);
      const changes = {
        ...(stored?.title !== approved.title ? { title: approved.title } : {}),
        ...(approved.authors.length > 0 && stored?.authors.join('\n') !== approved.authors.join('\n') ? { authors: approved.authors } : {}),
        ...(approved.seriesName && (stored?.seriesName !== approved.seriesName || stored.seriesIndex !== approved.seriesIndex)
          ? { seriesName: approved.seriesName, seriesIndex: approved.seriesIndex }
          : {}),
      };
      if (Object.keys(changes).length > 0) await this.books.updateMetadata(bookId, changes, user);
      const fetcher = this.moduleRef.get(BookMetadataFetchOrchestratorService, { strict: false });
      if (options.findDetails) await fetcher.scheduleRequestedBooks(libraryId, [bookId]);
      else await fetcher.scheduleImportedBooksIfEligible(libraryId, [bookId]);
    } catch (err) {
      this.logger.warn(
        `[book_sources.fill_details] [fail] bookId=${bookId} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - the book was made without all of its details`,
      );
    }
  }
}
