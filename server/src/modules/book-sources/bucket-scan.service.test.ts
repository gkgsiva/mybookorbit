import type { BucketFileRow, NewBucketFileRow } from '../../db/cloud-schema';
import type { BucketFilesService } from '../cloud-storage/bucket-files.service';
import type { BucketBooksRepository, BucketFileDetails } from './bucket-books.repository';
import { BucketScanService } from './bucket-scan.service';

type StoredFile = Omit<NewBucketFileRow, 'clear'> & { clear?: boolean };

describe('BucketScanService', () => {
  let stored: Map<string, StoredFile>;
  let listed: { key: string; size: number }[];
  const bucket = { all: vi.fn(), listingTruncated: vi.fn(), readRange: vi.fn() };
  const after = (key: string, pending: boolean) =>
    Promise.resolve(
      [...stored.values()]
        .filter((row) => row.objectKey > key && Boolean(row.pending) === pending)
        .sort((a, b) => (a.objectKey < b.objectKey ? -1 : 1)),
    );
  const repo = {
    knownSizes: () => Promise.resolve(new Map([...stored.values()].map((row) => [row.objectKey, row.sizeBytes]))),
    save: vi.fn((rows: NewBucketFileRow[]) => {
      for (const row of rows) stored.set(row.objectKey, row);
      return Promise.resolve();
    }),
    forget: vi.fn((keys: string[]) => {
      for (const key of keys) stored.delete(key);
      return Promise.resolve();
    }),
    forgetUsesOfDeletedBooks: vi.fn(),
    countPending: () => after('', true).then((rows) => rows.length),
    pendingAfter: (key: string) => after(key, true) as Promise<BucketFileRow[]>,
    namedAfter: (key: string) => after(key, false) as Promise<BucketFileRow[]>,
    setDetails: vi.fn((key: string, details: BucketFileDetails) => {
      stored.set(key, { ...stored.get(key)!, ...details });
      return Promise.resolve();
    }),
    clearAuthors: vi.fn(),
  };
  let scanner: BucketScanService;

  beforeEach(() => {
    vi.clearAllMocks();
    stored = new Map();
    listed = [
      { key: 'in/Frank Herbert - Dune.pdf', size: 10 },
      { key: 'in/cover.jpg', size: 5 },
      { key: 'in/track.mp3', size: 5 },
    ];
    bucket.all.mockImplementation(() => Promise.resolve(listed));
    bucket.listingTruncated.mockReturnValue(false);
    repo.clearAuthors.mockResolvedValue([]);
    scanner = new BucketScanService(bucket as unknown as BucketFilesService, repo as unknown as BucketBooksRepository);
  });

  async function scan() {
    expect(scanner.start().running).toBe(true);
    await vi.waitFor(() => expect(scanner.status().running).toBe(false));
    return scanner.status();
  }

  it('lists ebooks only, and reads again only what changed', async () => {
    expect(await scan()).toMatchObject({ total: 0, failed: 0, error: null });
    expect([...stored.values()]).toMatchObject([
      { objectKey: 'in/Frank Herbert - Dune.pdf', title: 'Dune', authors: ['Frank Herbert'], pending: false },
    ]);

    listed.push({ key: 'in/New.pdf', size: 1 });
    await scan();
    expect(repo.save.mock.lastCall![0].map((row) => row.objectKey)).toEqual(['in/New.pdf']);
  });

  it('forgets files that left the bucket, unless the listing was cut short', async () => {
    await scan();
    listed = [];
    bucket.listingTruncated.mockReturnValue(true);
    expect((await scan()).truncated).toBe(true);
    expect(stored.size).toBe(1);

    bucket.listingTruncated.mockReturnValue(false);
    await scan();
    expect(stored.size).toBe(0);
  });

  it('leaves a file the store would not give for the next run', async () => {
    listed = [{ key: 'in/Frank Herbert - Dune.mobi', size: 100 }];
    bucket.readRange.mockRejectedValueOnce(new Error('SlowDown'));
    expect(await scan()).toMatchObject({ total: 1, processed: 1, failed: 1 });
    expect(stored.get(listed[0].key)?.pending).toBe(true);

    bucket.readRange.mockResolvedValue(Buffer.alloc(10));
    expect(await scan()).toMatchObject({ total: 1, processed: 1, failed: 0 });
    expect(bucket.readRange).toHaveBeenLastCalledWith(listed[0].key, 0, 99);
    expect(stored.get(listed[0].key)).toMatchObject({ pending: false, title: 'Dune', clear: false });
  });

  it('uses authors found inside other files to tell author and title apart', async () => {
    listed = [{ key: 'in/Dune - Frank Herbert.pdf', size: 10 }];
    repo.clearAuthors.mockResolvedValue(['Frank Herbert']);
    await scan();
    expect(stored.get(listed[0].key)).toMatchObject({ title: 'Dune', authors: ['Frank Herbert'] });
  });

  it('reports a bucket that cannot be listed', async () => {
    bucket.all.mockRejectedValueOnce(new Error('AccessDenied'));
    const status = await scan();
    expect(status.error).toBe('AccessDenied');
    expect(status.finishedAt).not.toBeNull();
  });
});
