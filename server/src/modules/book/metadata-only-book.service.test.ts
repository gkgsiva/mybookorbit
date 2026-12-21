import { ConflictException } from '@nestjs/common';

import { MetadataOnlyBookService } from './metadata-only-book.service';

function makeService(providerRows: Array<{ bookId: number }> = []) {
  const where = vi.fn().mockResolvedValue(providerRows);
  const innerJoin = vi.fn().mockReturnValue({ where });
  const from = vi.fn().mockReturnValue({ innerJoin });
  const db = {
    select: vi.fn().mockReturnValue({ from }),
    selectDistinct: vi.fn().mockReturnValue({ from }),
  };
  const libraryService = { verifyAccessLevel: vi.fn().mockResolvedValue(undefined) };
  const coverStore = { saveExtracted: vi.fn().mockResolvedValue(true) };
  const service = new MetadataOnlyBookService(db as never, libraryService as never, coverStore as never);
  return { service, libraryService };
}

describe('MetadataOnlyBookService', () => {
  it('reuses an existing book for an exact provider identifier in the selected library', async () => {
    const { service, libraryService } = makeService([{ bookId: 42 }]);

    const result = await service.create(
      {
        libraryId: 7,
        title: 'Dune',
        authors: ['Frank Herbert'],
        providerIdentifiers: { hardcover: 'book-42' },
      },
      { id: 3 } as never,
    );

    expect(libraryService.verifyAccessLevel).toHaveBeenCalledWith(expect.anything(), 7, 'editor');
    expect(result).toEqual({ bookId: 42, outcome: 'reused' });
  });

  it('requires confirmation for ambiguous title matches', async () => {
    const { service } = makeService([]);
    const db = (service as unknown as { db: { select: ReturnType<typeof vi.fn> } }).db;
    db.select = vi
      .fn()
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([{ bookId: 11 }, { bookId: 12 }]),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        }),
      });

    await expect(service.create({ libraryId: 7, title: 'Dune', authors: ['Frank Herbert'] }, { id: 3 } as never)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
