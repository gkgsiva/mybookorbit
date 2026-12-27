import { ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import type { BucketFileRow } from '../../db/cloud-schema';
import type { MetadataOnlyBookService } from '../book/metadata-only-book.service';
import type { BucketFilesService } from '../cloud-storage/bucket-files.service';
import type { LibraryService } from '../library/library.service';
import type { BookSourcesAccess } from './book-sources-access.service';
import type { BucketBookCreator } from './bucket-book-creator.service';
import { BucketBookMatcher } from './bucket-book-matcher.service';
import type { BucketBooksRepository } from './bucket-books.repository';
import { BucketBooksService } from './bucket-books.service';
import type { BucketScanService } from './bucket-scan.service';

describe('BucketBooksService', () => {
  const user = { id: 7 } as RequestUser;
  const options = { allFormats: false, findDetails: true };
  const running = { running: true };
  const file = (objectKey: string, fields: Partial<BucketFileRow> = {}) =>
    ({
      objectKey,
      sizeBytes: 5,
      workId: 'w',
      title: 'Dune',
      authors: ['Frank Herbert'],
      clear: true,
      hidden: false,
      pending: false,
      ...fields,
    }) as BucketFileRow;

  const repo = { page: vi.fn(), counts: vi.fn(), filesOf: vi.fn(), edit: vi.fn(), setHidden: vi.fn() };
  const bucket = { enabled: vi.fn() };
  const scanner = { start: vi.fn(() => running), status: vi.fn(() => running) };
  const creator = { add: vi.fn(() => running), addEveryClear: vi.fn(() => running), stop: vi.fn(), status: vi.fn(() => running) };
  const access = { assertMayAddFiles: vi.fn() };
  const libraries = { verifyAccess: vi.fn(), verifyAccessLevel: vi.fn() };
  const books = { findIdentityMatches: vi.fn() };
  let service: BucketBooksService;

  beforeEach(() => {
    vi.resetAllMocks();
    repo.counts.mockResolvedValue({ clear: 3, check: 1, hidden: 0 });
    service = new BucketBooksService(
      repo as unknown as BucketBooksRepository,
      bucket as unknown as BucketFilesService,
      scanner as unknown as BucketScanService,
      new BucketBookMatcher(books as unknown as MetadataOnlyBookService),
      creator as unknown as BucketBookCreator,
      access as unknown as BookSourcesAccess,
      libraries as unknown as LibraryService,
    );
  });

  it('reads the bucket only when cloud storage is on', () => {
    bucket.enabled.mockReturnValue(false);
    expect(() => service.scan()).toThrow(ServiceUnavailableException);
    expect(scanner.start).not.toHaveBeenCalled();
    bucket.enabled.mockReturnValue(true);
    service.scan();
    expect(scanner.start).toHaveBeenCalledOnce();
  });

  it('shows each book with all its files and whether the library has it', async () => {
    repo.page.mockResolvedValue({ workIds: ['w', 'gone'], total: 2 });
    repo.filesOf.mockResolvedValue(new Map([['w', [file('in/Dune.epub'), file('in/Dune.pdf', { pending: true })]]]));
    const match = { bookId: 4, title: 'Dune', authors: ['Frank Herbert'], hasFiles: false, reasons: ['title', 'author'], confirmed: false };
    books.findIdentityMatches.mockResolvedValue([{ matches: [match], overflow: false }]);

    const { items, total, counts } = await service.page(1, { page: 1, size: 25, show: 'all' }, user);
    expect(total).toBe(2);
    expect(counts.clear).toBe(3);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ workId: 'w', pending: true, hidden: false, state: 'withoutFile', matches: [{ bookId: 4 }] });
    expect(items[0].files).toHaveLength(2);
  });

  it('shows nothing of a library the user may not see', async () => {
    libraries.verifyAccess.mockRejectedValue(new ForbiddenException());
    await expect(service.page(1, { page: 1, size: 25, show: 'all' }, user)).rejects.toThrow(ForbiddenException);
    await expect(service.status(1, user)).rejects.toThrow(ForbiddenException);
    expect(repo.page).not.toHaveBeenCalled();
  });

  it('makes books only for an editor who may add files', async () => {
    libraries.verifyAccessLevel.mockRejectedValueOnce(new ForbiddenException());
    await expect(service.createClear(1, options, user)).rejects.toThrow(ForbiddenException);
    access.assertMayAddFiles.mockImplementationOnce(() => {
      throw new ForbiddenException();
    });
    await expect(service.create(1, { items: [{ workId: 'w' }], ...options }, user)).rejects.toThrow(ForbiddenException);
    expect(creator.add).not.toHaveBeenCalled();
    expect(creator.addEveryClear).not.toHaveBeenCalled();

    await service.create(1, { items: [{ workId: 'w' }], ...options }, user);
    expect(creator.add).toHaveBeenCalledWith([{ workId: 'w' }], { libraryId: 1, user, options });
    await service.createClear(1, options, user);
    expect(creator.addEveryClear).toHaveBeenCalledWith(3, { libraryId: 1, user, options });
    await service.stop(1, user);
    expect(creator.stop).toHaveBeenCalledWith(1);
    expect(libraries.verifyAccessLevel).toHaveBeenCalledWith(user, 1, 'editor');
  });

  it('stores tidied details, and says so when the file has left the list', async () => {
    const dto = { title: '  Dune\n', authors: ['Frank  Herbert', 'Unknown'], seriesName: null, seriesIndex: null };
    repo.edit.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { workId } = await service.edit('w', dto);
    expect(repo.edit).toHaveBeenCalledWith('w', { workId, title: 'Dune', authors: ['Frank Herbert'], seriesName: null, seriesIndex: null });
    await expect(service.edit('w', dto)).rejects.toThrow(NotFoundException);
  });

  it('hides and brings back books', async () => {
    await service.hide(['w'], true);
    expect(repo.setHidden).toHaveBeenCalledWith(['w'], true);
  });
});
