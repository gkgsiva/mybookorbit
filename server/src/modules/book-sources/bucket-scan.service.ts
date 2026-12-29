import { Injectable, Logger } from '@nestjs/common';
import { extname } from 'path';

import { parseSeriesIndex, type BucketScanStatus } from '@bookorbit/types';

import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { BucketFileRow, NewBucketFileRow } from '../../db/cloud-schema';
import { BucketFilesService, type BucketObject } from '../cloud-storage/bucket-files.service';
import { BucketBooksRepository, type BucketFileDetails } from './bucket-books.repository';
import { BucketReadError, hasReadableDetails, readFileDetails, type FileDetails } from './bucket-file-details';
import { authorKey, guessFromName, mayBeSameTitle, workIdOf } from './bucket-name-guess';
import { formatRank, scoreFile } from './match-text';

const READ_BATCH = 100;
const READ_CONCURRENCY = 4;
/** Audiobooks are left out: one book is often a folder of tracks, which file names alone do not tell apart. */
export const EBOOK_FORMATS = new Set(['epub', 'kepub', 'pdf', 'mobi', 'azw', 'azw3', 'fb2', 'cbz', 'cbr', 'cb7', 'djvu']);
const NOT_AUTHORS = new Set(['unknown', 'unknown author', 'various', 'various authors', 'anonymous', 'author', 'calibre', 'admin', 'user']);

export function formatOf(key: string): string {
  return extname(key).slice(1).toLowerCase();
}

function tidy(text: string, maxLength: number): string {
  return Array.from(text, (char) => (char.charCodeAt(0) < 32 ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function bookDetails(guess: Pick<FileDetails, 'title' | 'authors' | 'seriesName' | 'seriesIndex'>) {
  const authors = [...new Set(guess.authors.map((name) => tidy(name, 300)))].filter((name) => name && !NOT_AUTHORS.has(name.toLowerCase()));
  const title = tidy(guess.title, 1000) || 'Untitled';
  const seriesName = tidy(guess.seriesName ?? '', 500) || null;
  return { workId: workIdOf(title, authors), title, authors, seriesName, seriesIndex: seriesName ? parseSeriesIndex(guess.seriesIndex) : null };
}

/** What a file is once its inside has been read: `inside` is null when it says nothing usable. */
export function detailsOf(key: string, inside: FileDetails | null, knownAuthors?: ReadonlySet<string>): BucketFileDetails {
  const named = guessFromName(key, knownAuthors);
  if (!inside) return { ...bookDetails(named), isbn: null, insideFile: false, clear: false, pending: false };
  const own = bookDetails(inside);
  const sameBook = mayBeSameTitle(named.title, own.title);
  const details = bookDetails({
    title: own.title,
    authors: own.authors.length > 0 ? own.authors : named.authors,
    seriesName: own.seriesName ?? (sameBook ? named.seriesName : null),
    seriesIndex: own.seriesName ? own.seriesIndex : named.seriesIndex,
  });
  return {
    ...details,
    isbn: inside.isbn,
    insideFile: true,
    clear: own.authors.length > 0 && scoreFile(details, key) > 0,
    pending: false,
  };
}

/** Lists the bucket and reads from each new book file which book it is. One run at a time for the whole server. */
@Injectable()
export class BucketScanService {
  private readonly logger = new Logger(BucketScanService.name);
  private current: BucketScanStatus = { running: false, total: 0, processed: 0, failed: 0, finishedAt: null, error: null, truncated: false };

  constructor(
    private readonly bucket: BucketFilesService,
    private readonly repo: BucketBooksRepository,
  ) {}

  status(): BucketScanStatus {
    return { ...this.current };
  }

  /** Files already read are skipped, so a run a restart cut short goes on where it was. */
  start(): BucketScanStatus {
    if (!this.current.running) {
      this.current = { running: true, total: 0, processed: 0, failed: 0, finishedAt: null, error: null, truncated: false };
      void this.run(this.current);
    }
    return this.status();
  }

  private async run(status: BucketScanStatus): Promise<void> {
    const event = 'book_sources.scan_bucket';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] - reading the book files in the bucket`);
    try {
      const files = (await this.bucket.all({ fresh: true })).filter(({ key }) => EBOOK_FORMATS.has(formatOf(key)));
      status.truncated = this.bucket.listingTruncated();
      await this.store(files, status.truncated);
      status.total = await this.repo.countPending();
      await this.readPending(status);
      await this.guessAgain();
      this.logger.log(
        `[${event}] [end] durationMs=${Date.now() - startedAt} fileCount=${files.length} readCount=${status.processed - status.failed} failedCount=${status.failed} truncated=${status.truncated} - bucket read`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      status.error = message.slice(0, 300);
      this.logger.warn(
        `[${event}] [fail] durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(message)}" - reading the bucket failed`,
      );
    } finally {
      status.finishedAt = new Date().toISOString();
      status.running = false;
    }
  }

  private async store(files: BucketObject[], truncated: boolean): Promise<void> {
    const known = await this.repo.knownSizes();
    const changed: NewBucketFileRow[] = [];
    for (const { key, size } of files) {
      if (known.get(key) !== size) {
        const pending = hasReadableDetails(formatOf(key));
        changed.push({ objectKey: key, sizeBytes: size, formatRank: formatRank(key), pending, ...bookDetails(guessFromName(key)) });
      }
      known.delete(key);
    }
    await this.repo.save(changed);
    if (!truncated) await this.repo.forget([...known.keys()]);
    await this.repo.forgetUsesOfDeletedBooks();
  }

  private async readPending(status: BucketScanStatus): Promise<void> {
    for (let after = ''; ;) {
      const rows = await this.repo.pendingAfter(after, READ_BATCH);
      if (rows.length === 0) return;
      await mapWithConcurrency(rows, READ_CONCURRENCY, async (row) => {
        if (!(await this.readOne(row))) status.failed += 1;
        status.processed += 1;
      });
      after = rows.at(-1)!.objectKey;
    }
  }

  /** A file the store would not give stays pending, for the next run. */
  private async readOne({ objectKey, sizeBytes }: BucketFileRow): Promise<boolean> {
    try {
      const inside = await readFileDetails(formatOf(objectKey), sizeBytes, (start, end) => this.bucket.readRange(objectKey, start, end));
      await this.repo.setDetails(objectKey, detailsOf(objectKey, inside));
      return true;
    } catch (err) {
      if (!(err instanceof BucketReadError)) throw err;
      this.logger.warn(
        `[book_sources.read_file] [fail] key="${sanitizeLogValue(objectKey)}" errorClass=${err.name} error="${sanitizeLogValue(err.message)}" - bucket file not read`,
      );
      return false;
    }
  }

  /** The authors named inside other files settle which side of "A - B" is the author. */
  private async guessAgain(): Promise<void> {
    const authors = new Set((await this.repo.clearAuthors()).map(authorKey));
    if (authors.size === 0) return;
    for (let after = ''; ;) {
      const rows = await this.repo.namedAfter(after, READ_BATCH);
      if (rows.length === 0) return;
      for (const row of rows) {
        const details = detailsOf(row.objectKey, null, authors);
        if (details.workId !== row.workId) await this.repo.setDetails(row.objectKey, details);
      }
      after = rows.at(-1)!.objectKey;
    }
  }
}
