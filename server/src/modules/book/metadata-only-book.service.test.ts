import { ConflictException } from '@nestjs/common';

import { MetadataOnlyBookService } from './metadata-only-book.service';

function makeService(providerRows: Array<{ bookId: number }> = []) {
  const where = vi.fn().mockResolvedValue(providerRows);
  const innerJoin = vi.fn().mockReturnValue({ where });
  const from = vi.fn().mockReturnValue({ innerJoin });
  const db = {
    select: vi.fn().mockReturnValue({ from }),
    selectDistinct: vi.fn().mockReturnValue({ from }),
    execute: vi.fn().mockResolvedValue({}),
    transaction: vi.fn(async (callback: (tx: never) => Promise<unknown>) => callback(db as never)),
  };
  const libraryService = { verifyAccessLevel: vi.fn().mockResolvedValue(undefined) };
  const coverStore = { saveExtracted: vi.fn().mockResolvedValue(true) };
  const service = new MetadataOnlyBookService(db as never, libraryService as never, coverStore as never);
  return { service, libraryService, db };
}

describe('MetadataOnlyBookService', () => {
  it('keeps processing after an item failure and safely retries the failed item', async () => {
    const { service } = makeService([]);
    const create = vi
      .spyOn(service, 'create')
      .mockResolvedValueOnce({ bookId: 1, outcome: 'added' })
      .mockRejectedValueOnce(new Error('temporary database failure'))
      .mockResolvedValueOnce({ bookId: 2, outcome: 'reused' })
      .mockResolvedValueOnce({ bookId: 3, outcome: 'added' });
    const items = [
      { libraryId: 7, title: 'One', authors: ['A'] },
      { libraryId: 7, title: 'Two', authors: ['A'] },
      { libraryId: 7, title: 'Three', authors: ['A'] },
    ];

    await expect(service.createBatch(items, { id: 3 } as never)).resolves.toEqual([
      { bookId: 1, outcome: 'added' },
      { bookId: 0, outcome: 'failed' },
      { bookId: 2, outcome: 'reused' },
    ]);
    await expect(service.createBatch([items[1]!], { id: 3 } as never)).resolves.toEqual([{ bookId: 3, outcome: 'added' }]);
    expect(create).toHaveBeenCalledTimes(4);
  });

  it('reuses an existing book for an exact provider identifier in the selected library', async () => {
    const { service, libraryService, db } = makeService([{ bookId: 42 }]);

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
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(db.execute).toHaveBeenCalledOnce();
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
