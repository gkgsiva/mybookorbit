import { Test } from '@nestjs/testing';

import { BookService } from '../book/book.service';
import { BookMetadataLockService } from '../book-metadata-lock/book-metadata-lock.service';
import { HardcoverLibraryApi, pickSeriesBooks, type HcBook } from './hardcover-library.api';
import { includeOf } from './hardcover-library.include';
import { HardcoverLibraryRepository } from './hardcover-library.repository';
import { collectionNames, HardcoverLibrarySyncService } from './hardcover-library-sync.service';

const book = (id: number, series: HcBook['series'] = []): HcBook => ({
  id,
  title: `Book ${id}`,
  authors: ['A. Writer'],
  series,
  pages: null,
  releaseYear: null,
  description: null,
  rating: null,
  ratingsCount: null,
  genres: [],
  moods: [],
});

describe('Hardcover library snapshot', () => {
  const api = {
    me: vi.fn(),
    listBooks: vi.fn(),
    statusBooks: vi.fn(),
    followedSeries: vi.fn(),
    seriesBooks: vi.fn(),
  };
  let service: HardcoverLibrarySyncService;

  beforeEach(async () => {
    vi.resetAllMocks();
    api.me.mockResolvedValue({ username: 'reader', lists: [{ id: 7, name: 'Favourites' }] });
    api.listBooks.mockResolvedValue(new Map([[7, [book(1)]]]));
    api.statusBooks.mockResolvedValue([]);
    api.followedSeries.mockResolvedValue([{ id: 50, name: 'Mistborn' }]);
    api.seriesBooks.mockResolvedValue(new Map([[50, [book(1), book(2)]]]));
    const moduleRef = await Test.createTestingModule({
      providers: [
        HardcoverLibrarySyncService,
        { provide: HardcoverLibraryApi, useValue: api },
        { provide: HardcoverLibraryRepository, useValue: {} },
        { provide: BookService, useValue: {} },
        { provide: BookMetadataLockService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(HardcoverLibrarySyncService);
  });

  it('adds every book of a followed series and makes the series a shelf', async () => {
    const snap = await service.snapshot('token', includeOf({ wantToRead: false }));

    expect([...snap.books.keys()]).toEqual([1, 2]);
    expect(snap.shelves).toContainEqual({ kind: 'series', hardcoverId: 50, name: 'Mistborn', position: 0, bookIds: [1, 2] });
  });

  it('skips followed series when the option is off', async () => {
    const snap = await service.snapshot('token', includeOf({ wantToRead: false, followedSeries: false }));

    expect(api.followedSeries).not.toHaveBeenCalled();
    expect(snap.shelves.map((s) => s.kind)).toEqual(['list']);
  });

  it('names a series collection apart from a list of the same name', () => {
    expect(collectionNames({ kind: 'series', hardcoverId: 50, name: 'Mistborn', position: 0 }).slice(0, 3)).toEqual([
      'Mistborn',
      'Mistborn (Hardcover)',
      'Mistborn (Hardcover series)',
    ]);
  });

  it('follows series by default, also for libraries saved before the option existed', () => {
    expect(includeOf({ lists: true, wantToRead: true, allShelves: true }).followedSeries).toBe(true);
    expect(includeOf({ followedSeries: false }).followedSeries).toBe(false);
  });

  it('keeps one book per position in the language most of the series is in', () => {
    const picked = pickSeriesBooks([
      { position: 1, book: book(1), language: 'english' },
      { position: 2, book: book(20), language: 'german' },
      { position: 2, book: book(2), language: 'english' },
      { position: 3, book: book(30), language: 'german' },
      { position: 4, book: book(4), language: null },
      { position: 4.5, book: book(45), language: 'english' },
      { position: 5, book: book(5), language: 'english' },
    ]);

    expect(picked.map((b) => b.id)).toEqual([1, 2, 4, 5]);
    expect(pickSeriesBooks([{ position: 1, book: book(9), language: null }]).map((b) => b.id)).toEqual([9]);
  });
});
