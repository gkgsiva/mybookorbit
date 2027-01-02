import { mkdtemp, rm, writeFile } from 'fs/promises';
import type { ModuleRef } from '@nestjs/core';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Readable } from 'stream';
import { text } from 'stream/consumers';

import type { RequestUser } from '../../common/types/request-user';
import type { BucketFilesService } from '../cloud-storage/bucket-files.service';
import type { ServerFilesService } from '../cloud-storage/server-files.service';
import type { BucketBooksRepository } from './bucket-books.repository';
import { BucketCopyQueue } from './bucket-copy-queue.service';

const user = { id: 7 } as RequestUser;

describe('BucketCopyQueue', () => {
  let dir: string;
  let release: (() => void)[];
  let added: [number, string, string][];
  let queue: BucketCopyQueue;
  const recordUse = vi.fn(() => Promise.resolve());

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'copy-queue-'));
    release = [];
    added = [];
    recordUse.mockClear();
    const store = (name: string) => ({
      withLocalCopy: async (key: string, use: (path: string) => Promise<unknown>) => {
        await new Promise<void>((resolve) => release.push(resolve));
        if (key.includes('gone')) throw new Error('NoSuchKey');
        const path = join(dir, 'file');
        await writeFile(path, `${name} bytes of ${key}`);
        return use(path);
      },
    });
    const upload = {
      addFileToBook: async (bookId: number, filename: string, stream: Readable) => {
        added.push([bookId, filename, await text(stream)]);
      },
    };
    queue = new BucketCopyQueue(
      store('bucket') as unknown as BucketFilesService,
      { get: () => upload } as unknown as ModuleRef,
      { recordUse } as unknown as BucketBooksRepository,
      store('server') as unknown as ServerFilesService,
    );
  });

  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function next(): Promise<void> {
    await vi.waitFor(() => expect(release.length).toBeGreaterThan(0));
    release.shift()!();
  }

  it('copies one file at a time and keeps the count when more are added', async () => {
    expect(queue.libraryStatus(1)).toEqual({ running: false, total: 0, processed: 0, failed: 0 });
    expect(queue.add(1, [{ bookId: 10, key: 'old/Dune.epub' }], user)).toBe(1);
    expect(
      queue.add(
        1,
        [
          { bookId: 10, key: 'old/Dune.pdf' },
          { bookId: 11, key: 'old/gone.epub' },
        ],
        user,
      ),
    ).toBe(1);
    expect(queue.bookStatus(10)).toEqual({ state: 'waiting', error: null });

    await next();
    await vi.waitFor(() => expect(queue.bookStatus(10).state).toBe('done'));
    expect(added).toEqual([[10, 'Dune.epub', 'bucket bytes of old/Dune.epub']]);
    expect(queue.bookStatus(11).state).toBe('waiting');

    await next();
    await vi.waitFor(() => expect(queue.libraryStatus(1)).toEqual({ running: false, total: 2, processed: 2, failed: 1 }));
    expect(queue.bookStatus(11)).toEqual({ state: 'error', error: 'NoSuchKey' });
  });

  it('copies from the server without counting it as a bucket file', async () => {
    queue.add(1, [{ bookId: 12, key: 'done/Dune.epub', store: 'server' }], user);
    await next();
    await vi.waitFor(() => expect(queue.bookStatus(12).state).toBe('done'));
    expect(added).toEqual([[12, 'Dune.epub', 'server bytes of done/Dune.epub']]);
    expect(recordUse).not.toHaveBeenCalled();
  });

  it('lets a failed book be tried again', async () => {
    queue.add(1, [{ bookId: 11, key: 'old/gone.epub' }], user);
    await next();
    await vi.waitFor(() => expect(queue.bookStatus(11).state).toBe('error'));
    expect(queue.add(1, [{ bookId: 11, key: 'old/Dune.epub' }], user)).toBe(1);
    await next();
    await vi.waitFor(() => expect(queue.bookStatus(11)).toEqual({ state: 'done', error: null }));
  });

  it('asks before each copy, tells the outcome, and says when all is done', async () => {
    const after = vi.fn(() => Promise.resolve());
    const no = () => Promise.resolve(false);
    const yes = () => Promise.resolve(true);
    await queue.idle(1);
    queue.add(
      1,
      [
        { bookId: 1, key: 'old/skipped.epub', before: no, after },
        { bookId: 2, key: 'old/Dune.epub', before: yes, after },
        { bookId: 3, key: 'old/gone.epub', before: yes, after },
      ],
      user,
    );
    const idle = queue.idle(1);
    await next();
    await next();
    await idle;
    expect(after.mock.calls).toEqual([[null], ['NoSuchKey']]);
    expect(queue.libraryStatus(1)).toEqual({ running: false, total: 2, processed: 2, failed: 1 });
    expect(queue.bookStatus(1).state).toBe('idle');
  });
});
