import { BadRequestException, ForbiddenException } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import type { BucketFilesService, BucketObject } from '../cloud-storage/bucket-files.service';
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
  const bucket = { all: vi.fn(), browse: vi.fn(), enabled: vi.fn(), isForeignBook: vi.fn() };
  const queue = { add: vi.fn(), bookStatus: vi.fn(), libraryStatus: vi.fn() };
  const access = { book: vi.fn(), assertMayAddFiles: vi.fn() };
  const libraries = { verifyAccess: vi.fn() };
  let service: BucketMatchService;

  beforeEach(() => {
    vi.resetAllMocks();
    bucket.all.mockResolvedValue(files);
    bucket.enabled.mockReturnValue(true);
    bucket.isForeignBook.mockReturnValue(true);
    access.book.mockResolvedValue(dune);
    queue.add.mockImplementation((_libraryId: number, tasks: unknown[]) => tasks.length);
    service = new BucketMatchService(
      repo as unknown as BookSourcesRepository,
      bucket as unknown as BucketFilesService,
      queue as unknown as BucketCopyQueue,
      access as unknown as BookSourcesAccess,
      libraries as unknown as LibraryService,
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
    expect(queue.add).toHaveBeenCalledWith(1, [{ bookId: 1, key: files[0].key }], user);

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
    queue.libraryStatus.mockReturnValue('library status');
    expect(await service.copyStatus(1, user)).toBe('book status');
    expect(await service.matchStatus(1, user)).toBe('library status');
    access.book.mockRejectedValue(new ForbiddenException());
    libraries.verifyAccess.mockRejectedValue(new ForbiddenException());
    await expect(service.copyStatus(1, user)).rejects.toThrow(ForbiddenException);
    await expect(service.matchStatus(1, user)).rejects.toThrow(ForbiddenException);
  });

  it('queues clear matches in batches and gives no file to two books', async () => {
    const twin = { ...dune, bookId: 3 };
    repo.after.mockImplementation((_scope: unknown, after: number) =>
      Promise.resolve([dune, emma, twin].filter((row) => row.bookId > after).slice(0, 2)),
    );
    expect(await service.matchLibrary(1, user)).toEqual({ queued: 1 });
    expect(queue.add).toHaveBeenCalledWith(1, [{ bookId: 2, key: files[1].key }], user);
    expect(bucket.all).toHaveBeenCalledWith({ fresh: true });
  });
});
