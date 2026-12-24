import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';

import { ZipArchive } from 'archiver';
import * as unzipper from 'unzipper';

describe('unzipper source errors', () => {
  let archive: Buffer;

  beforeAll(async () => {
    const zip = new ZipArchive();
    zip.append('content', { name: 'a.txt' });
    void zip.finalize();
    archive = await buffer(zip);
  });

  /** Fails the given read the way a file does when it is deleted between two reads. */
  function openFailingAt(failedRead: number) {
    let reads = 0;
    return unzipper.Open.custom({
      size: () => Promise.resolve(archive.length),
      stream: (offset: number, length?: number) => {
        reads += 1;
        if (reads !== failedRead) return Readable.from([archive.subarray(offset, length ? offset + length : undefined)]);
        return new Readable({ read: () => {}, construct: (done) => done(new Error('file is gone')) });
      },
    });
  }

  async function readEntry(failedRead: number): Promise<string> {
    const directory = await openFailingAt(failedRead);
    return (await directory.files[0]!.buffer()).toString();
  }

  it('reads an intact archive', async () => {
    await expect(readEntry(0)).resolves.toBe('content');
  });

  it.each([
    ['end of the directory', 1],
    ['directory', 2],
    ['entry', 3],
  ])('rejects instead of crashing the process when the %s cannot be read', async (_name, failedRead) => {
    await expect(readEntry(failedRead)).rejects.toThrow('file is gone');
  });
});
