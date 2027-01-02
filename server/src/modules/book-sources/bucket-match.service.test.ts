import { BadRequestException, ForbiddenException } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import type { BucketFilesService, BucketObject } from '../cloud-storage/bucket-files.service';
import type { ServerFilesService } from '../cloud-storage/server-files.service';
import type { LibraryService } from '../library/library.service';
import type { BookSourcesAccess } from './book-sources-access.service';
import type { BookSourcesRepository, WantedBook } from './book-sources.repository';
import type { BucketCopyQueue } from './bucket-copy-queue.service';
import { BucketMatchService } from './bucket-match.service';

describe('BucketMatchService', () => {
  const user = { id: 7, isSuperuser: false, contentFilters: { rules: 'mine' } } as unknown as RequestUser;
  const book = (bookId: number, title: string, author: string): WantedBook => ({
    bookId,
    libraryId: 1,
    title,
    authors: [author],
    seriesName: null,
    seriesIndex: null,
  });
  const dune = book(1, 'Dune', 'Frank Herbert');
  const emma = book(2, 'Emma', 'Jane Austen');
  const files: BucketObject[] = ['in/Frank Herbert - Dune.epub', 'in/Jane Austen - Emma.epub', 'Notes.pdf'].map((key) => ({ key, size: 5 }));

  const repo = { page: vi.fn(), after: vi.fn() };
  const bucket = { all: vi.fn(), browse: vi.fn(), enabled: vi.fn(), isForeignBook: vi.fn(), readRange: vi.fn() };
  const server = { all: vi.fn(), browse: vi.fn(), enabled: vi.fn(), isForeignBook: vi.fn() };
  const queue = { add: vi.fn(), bookStatus: vi.fn(), libraryStatus: vi.fn() };
  const access = { book: vi.fn(), assertMayAddFiles: vi.fn() };
  const libraries = { verifyAccess: vi.fn() };
  const IDLE = { running: false, total: 0, processed: 0, failed: 0 };
  const COPYING = { running: true, total: 2, processed: 1, failed: 0 };
  let service: BucketMatchService;

  beforeEach(() => {
    vi.resetAllMocks();
    bucket.all.mockResolvedValue(files);
    bucket.enabled.mockReturnValue(true);
    bucket.isForeignBook.mockReturnValue(true);
    access.book.mockResolvedValue(dune);
    queue.libraryStatus.mockReturnValue(IDLE);
    queue.add.mockImplementation((_libraryId: number, tasks: unknown[]) => tasks.length);
    service = new BucketMatchService(
      repo as unknown as BookSourcesRepository,
      bucket as unknown as BucketFilesService,
      queue as unknown as BucketCopyQueue,
      access as unknown as BookSourcesAccess,
      libraries as unknown as LibraryService,
      server as unknown as ServerFilesService,
    );
  });

  it('names files by folder when browsing', async () => {
    bucket.browse.mockResolvedValue({ folders: ['in/'], files: [files[0], files[2]], truncated: false });
    expect(await service.browse()).toEqual({
      folders: ['in/'],
      files: [
        { key: files[0].key, name: 'Frank Herbert - Dune.epub', folder: 'in', sizeBytes: 5 },
        { key: 'Notes.pdf', name: 'Notes.pdf', folder: '', sizeBytes: 5 },
      ],
      truncated: false,
    });
  });

  it('finds files by the beginning of each word', async () => {
    expect((await service.search('herb dun')).map((file) => file.key)).toEqual([files[0].key]);
    expect(await service.search('herb emma')).toEqual([]);
    expect(await service.search(' - ')).toEqual([]);
  });

  it('looks on the server when asked to, and copies from there', async () => {
    const file = { key: 'done/Frank Herbert - Dune.epub', size: 9 };
    server.all.mockResolvedValue([file]);
    server.browse.mockResolvedValue({ folders: ['done'], files: [], truncated: false });
    expect(await service.browse('', 'server')).toEqual({ folders: ['done'], files: [], truncated: false });
    expect((await service.search('dune', 'server')).map(({ key }) => key)).toEqual([file.key]);
    expect((await service.suggestions(1, user, 'server')).map(({ key }) => key)).toEqual([file.key]);
    expect(bucket.all).not.toHaveBeenCalled();

    await expect(service.copyToBook(1, file.key, user, 'server')).rejects.toThrow('Not a book file on the server');
    server.enabled.mockReturnValue(true);
    server.isForeignBook.mockReturnValue(true);
    await service.copyToBook(1, file.key, user, 'server');
    expect(queue.add).toHaveBeenCalledWith(dune.libraryId, [{ bookId: 1, key: file.key, store: 'server' }], user);
  });

  it('suggests the files named like the book', async () => {
    expect((await service.suggestions(1, user))[0]).toMatchObject({ key: files[0].key, name: 'Frank Herbert - Dune.epub' });
  });

  it('lists books without a file under the rules of the user', async () => {
    repo.page.mockResolvedValueOnce({ rows: [emma], total: 1 }).mockResolvedValueOnce({ rows: [], total: 0 });
    const { items } = await service.booksWithoutFile(1, { page: 1, size: 25 }, user);
    expect(items).toMatchObject([{ bookId: 2, suggestions: [{ key: files[1].key }] }]);
    expect(repo.page).toHaveBeenCalledWith({ libraryId: 1, contentFilters: user.contentFilters }, 1, 25, undefined);

    bucket.all.mockClear();
    expect((await service.booksWithoutFile(1, { page: 1, size: 25 }, user)).items).toEqual([]);
    expect(bucket.all).not.toHaveBeenCalled();
  });

  it('copies only book files of the bucket, for people who may add files', async () => {
    await service.copyToBook(1, files[0].key, user);
    expect(queue.add).toHaveBeenCalledWith(1, [{ bookId: 1, key: files[0].key, store: 'bucket' }], user);

    bucket.isForeignBook.mockReturnValue(false);
    await expect(service.copyToBook(1, 'secret.env', user)).rejects.toThrow(BadRequestException);
    access.assertMayAddFiles.mockImplementation(() => {
      throw new ForbiddenException();
    });
    await expect(service.copyToBook(1, files[0].key, user)).rejects.toThrow(ForbiddenException);
    expect(queue.add).toHaveBeenCalledOnce();
  });

  it('tells how copying goes only to people who may see the book or library', async () => {
    queue.bookStatus.mockReturnValue('book status');
    queue.libraryStatus.mockReturnValue(COPYING);
    expect(await service.copyStatus(1, user)).toBe('book status');
    expect(await service.matchStatus(1, user)).toEqual({ ...COPYING, checking: false, error: null });
    access.book.mockRejectedValue(new ForbiddenException());
    libraries.verifyAccess.mockRejectedValue(new ForbiddenException());
    await expect(service.copyStatus(1, user)).rejects.toThrow(ForbiddenException);
    await expect(service.matchStatus(1, user)).rejects.toThrow(ForbiddenException);
  });

  describe('matching a library', () => {
    const pdfs = ['Frank Herbert - Dune', 'Frank Herbert - Messiah', 'Jane Austen - Emma'].map((name) => ({ key: `in/${name}.pdf`, size: 5 }));
    const library = (...books: WantedBook[]) =>
      repo.after.mockImplementation((_scope: unknown, after: number) => Promise.resolve(books.filter((row) => row.bookId > after).slice(0, 2)));
    const finished = () => vi.waitFor(async () => expect((await service.matchStatus(1, user)).running).toBe(false));

    it('queues sure matches in batches and gives no file to two books', async () => {
      bucket.all.mockResolvedValue(pdfs);
      library(dune, emma, { ...dune, bookId: 3 });
      expect(await service.matchLibrary(1, user)).toMatchObject({ running: true, checking: true });
      await finished();
      expect(queue.add).toHaveBeenCalledWith(1, [{ bookId: 2, key: pdfs[2].key }], user);
      expect(bucket.all).toHaveBeenCalledWith({ fresh: true });
    });

    it('does not take a neighbour, and says when nothing was found', async () => {
      bucket.all.mockResolvedValue([{ key: 'in/Frank Herbert - Dune Messiah.pdf', size: 5 }]);
      library(dune);
      await service.matchLibrary(1, user);
      await finished();
      expect(queue.add).toHaveBeenCalledWith(1, [], user);
      expect(await service.matchStatus(1, user)).toEqual({ ...IDLE, checking: false, error: null });
    });

    it('runs one check at a time, and leaves files it cannot read', async () => {
      library(dune);
      let fail!: (error: Error) => void;
      bucket.readRange.mockReturnValue(new Promise((_, reject) => (fail = reject)));
      await service.matchLibrary(1, user);
      await vi.waitFor(async () => expect(await service.matchStatus(1, user)).toMatchObject({ checking: true, total: 1, processed: 0 }));
      await service.matchLibrary(1, user);
      expect(bucket.all).toHaveBeenCalledOnce();
      fail(new Error('timeout'));
      await finished();
      expect(queue.add).toHaveBeenCalledWith(1, [], user);
    });

    it('says why a check failed', async () => {
      bucket.all.mockRejectedValue(new Error('The bucket could not be listed'));
      await service.matchLibrary(1, user);
      await finished();
      expect(await service.matchStatus(1, user)).toEqual({ ...IDLE, checking: false, error: 'The bucket could not be listed' });
    });
  });
});
