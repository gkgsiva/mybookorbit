import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { createEpubFixture } from '../../../test/e2e/metadata-write/metadata-write-fixture-builder';
import { BucketReadError, readFileDetails } from './bucket-file-details';

function mobi(title: string, author: string, records = 2): Buffer {
  const listEnd = 78 + records * 8;
  const authorRecord = Buffer.alloc(8 + author.length);
  authorRecord.writeUInt32BE(100, 0);
  authorRecord.writeUInt32BE(authorRecord.length, 4);
  authorRecord.write(author, 8);
  const exth = Buffer.alloc(12);
  exth.write('EXTH', 0);
  exth.writeUInt32BE(1, 8);
  const header = Buffer.alloc(16 + 232);
  header.write('MOBI', 16);
  header.writeUInt32BE(232, 20);
  header.writeUInt32BE(0x40, 128);
  const record0 = Buffer.concat([header, exth, authorRecord, Buffer.from(title)]);
  record0.writeUInt32BE(record0.length - title.length, 84);
  record0.writeUInt32BE(title.length, 88);
  const head = Buffer.alloc(listEnd);
  head.writeUInt16BE(records, 76);
  for (let i = 0; i < records; i += 1) head.writeUInt32BE(i === 0 ? listEnd : listEnd + record0.length, 78 + i * 8);
  return Buffer.concat([head, record0, Buffer.alloc(200_000)]);
}

describe('readFileDetails', () => {
  let dir: string;
  let epub: Buffer;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'file-details-'));
    epub = await readFile(await createEpubFixture(dir, 'a.epub', { title: 'Piranesi', uid: 'x' }));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  function reader(file: Buffer) {
    const read = vi.fn((start: number, end: number) => Promise.resolve(file.subarray(start, end + 1)));
    return { read, run: (format: string) => readFileDetails(format, file.length, read) };
  }

  it('reads an EPUB in blocks', async () => {
    const { read, run } = reader(epub);
    expect(await run('epub')).toMatchObject({ title: 'Piranesi' });
    expect(read).toHaveBeenCalledTimes(Math.ceil(epub.length / 65536));
  });

  it('reads only the start of a MOBI, however many records it has', async () => {
    for (const records of [2, 9000]) {
      const file = mobi('Emma', 'Austen, Jane', records);
      const { read, run } = reader(file);
      expect(await run('mobi')).toMatchObject({ title: 'Emma', authors: ['Jane Austen'] });
      expect(Math.max(...read.mock.calls.map(([, end]) => end))).toBeLessThan(file.length - 1);
    }
  });

  it('says nothing about a damaged or empty file', async () => {
    expect(await reader(epub.subarray(0, epub.length - 60)).run('epub')).toBeNull();
    expect(await reader(Buffer.from('not a book')).run('epub')).toBeNull();
    expect(await reader(Buffer.from('not a book')).run('mobi')).toBeNull();
    expect(await reader(Buffer.alloc(0)).run('epub')).toBeNull();
  });

  it('tells a failing store from a bad file', async () => {
    const read = () => Promise.reject(new Error('AccessDenied'));
    await expect(readFileDetails('epub', 5000, read)).rejects.toBeInstanceOf(BucketReadError);
    await expect(readFileDetails('mobi', 5000, read)).rejects.toBeInstanceOf(BucketReadError);
  });
});
