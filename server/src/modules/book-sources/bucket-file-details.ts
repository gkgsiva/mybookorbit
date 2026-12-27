import { Readable } from 'stream';
import * as unzipper from 'unzipper';

import { splitMetadataIsbn } from '../../common/text-match/isbn-normalize';
import { withDeadline } from '../../common/utils/with-deadline.utils';
import { readOpfFromZip } from '../metadata/lib/epub';
import { parseMobiBuffer } from '../metadata/lib/mobi-parser';
import { splitAuthors, type BookGuess } from './bucket-name-guess';

const BLOCK = 64 * 1024;
/** Far more than the file list and OPF of a normal book need. */
const MAX_BYTES = 8 * 1024 * 1024;
/** A damaged zip can leave its reader waiting for bytes that never come. */
const READ_TIMEOUT_MS = 30_000;
const MOBI_MAX_HEAD = 2 * 1024 * 1024;

export type ReadRange = (start: number, end: number) => Promise<Buffer>;

export interface FileDetails extends BookGuess {
  isbn: string | null;
}

/** The store did not give the bytes, which says nothing about the file: it is worth another try. */
export class BucketReadError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'BucketReadError';
  }
}

/** Reads a remote file in blocks and keeps them, so an EPUB's list of files and its OPF take two or three requests. */
class BlockSource {
  private readonly blocks = new Map<number, Promise<Buffer>>();
  private failReading!: (error: Error) => void;
  /** Rejects on the first failed read. The zip reader does not pass every stream error on, and would wait forever. */
  readonly failed = new Promise<never>((_, reject) => {
    this.failReading = reject;
  });

  constructor(
    private readonly bytes: number,
    private readonly read: ReadRange,
  ) {
    this.failed.catch(() => undefined);
  }

  size(): Promise<number> {
    return Promise.resolve(this.bytes);
  }

  private block(index: number): Promise<Buffer> {
    let block = this.blocks.get(index);
    if (!block) {
      if ((this.blocks.size + 1) * BLOCK > MAX_BYTES) {
        const tooMuch = new Error('Too much of the file is needed to read its details');
        this.failReading(tooMuch);
        throw tooMuch;
      }
      block = this.read(index * BLOCK, Math.min((index + 1) * BLOCK, this.bytes) - 1).catch((error: unknown) => {
        const failure = new BucketReadError(error);
        this.failReading(failure);
        throw failure;
      });
      this.blocks.set(index, block);
    }
    return block;
  }

  private async *chunks(offset: number, length?: number): AsyncGenerator<Buffer> {
    const end = Math.min(this.bytes, length ? offset + length : this.bytes);
    for (let at = offset; at < end;) {
      const index = Math.floor(at / BLOCK);
      const block = await this.block(index);
      const from = at - index * BLOCK;
      const chunk = block.subarray(from, Math.min(block.length, end - index * BLOCK));
      if (chunk.length === 0) return;
      yield chunk;
      at += chunk.length;
    }
  }

  stream(offset: number, length?: number): Readable {
    return Readable.from(this.chunks(offset, length), { objectMode: false, highWaterMark: BLOCK });
  }
}

async function readEpub(size: number, read: ReadRange): Promise<FileDetails | null> {
  const source = new BlockSource(size, read);
  const opf = await withDeadline(
    Promise.race([unzipper.Open.custom(source as never).then(readOpfFromZip), source.failed]),
    AbortSignal.timeout(READ_TIMEOUT_MS),
  );
  if (!opf.title) return null;
  return {
    title: opf.title,
    authors: opf.authors.map((author) => author.name),
    seriesName: opf.seriesName,
    seriesIndex: opf.seriesIndex,
    isbn: opf.isbn13 ?? opf.isbn10,
  };
}

async function readMobi(size: number, read: ReadRange): Promise<FileDetails | null> {
  const get = (end: number) =>
    read(0, Math.min(size, end) - 1).catch((error: unknown) => {
      throw new BucketReadError(error);
    });
  let head = await get(BLOCK);
  if (head.length < 94) return null;
  const records = head.readUInt16BE(76);
  const needed = Math.max(78 + records * 8, records > 1 ? head.readUInt32BE(86) : 0);
  if (needed > MOBI_MAX_HEAD) return null;
  if (needed > head.length) head = await get(needed);
  const parsed = parseMobiBuffer(head);
  if (!parsed.title) return null;
  const isbn = splitMetadataIsbn(parsed.isbn);
  return {
    title: parsed.title,
    authors: parsed.authors.flatMap(splitAuthors),
    seriesName: null,
    seriesIndex: null,
    isbn: isbn.isbn13 ?? isbn.isbn10 ?? null,
  };
}

export function hasReadableDetails(format: string): boolean {
  return ['epub', 'kepub', 'mobi', 'azw', 'azw3'].includes(format);
}

/** What a book file says about itself, or null when it says nothing usable. Throws BucketReadError when the store fails. */
export async function readFileDetails(format: string, size: number, read: ReadRange): Promise<FileDetails | null> {
  if (size === 0) return null;
  try {
    return format === 'epub' || format === 'kepub' ? await readEpub(size, read) : await readMobi(size, read);
  } catch (error) {
    if (error instanceof BucketReadError) throw error;
    return null;
  }
}
