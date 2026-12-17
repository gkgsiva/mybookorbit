import { describe, expect, it, vi } from 'vitest';

import type { HardcoverSeriesLinkRow } from '../../db/cloud-schema';
import type { HcBook } from './hardcover-library.api';
import type { HardcoverSnapshot } from './hardcover-library-sync.service';
import { HardcoverSeriesGapsService, linkFromBooks, seriesKey } from './hardcover-series-gaps.service';
import type { SeriesMemberRow } from './hardcover-series-links.repository';

const book = (id: number, series: HcBook['series']): HcBook => ({
  id,
  title: `Book ${id}`,
  authors: ['A'],
  series,
  pages: null,
  releaseYear: null,
  description: null,
  rating: null,
  ratingsCount: null,
  genres: [],
  moods: [],
});

const member = (
  bookId: number,
  hardcoverBookId: number | null,
  seriesIndex: string | null,
  seriesId = 1,
  seriesName = 'Mistborn',
): SeriesMemberRow => ({
  seriesId,
  seriesName,
  bookId,
  seriesIndex,
  hardcoverBookId,
});

const mistborn = (position: number) => [{ id: 997, name: 'Mistborn', position, count: 3 }];

function service(members: SeriesMemberRow[], links: Partial<HardcoverSeriesLinkRow>[], seriesBooks: Map<number, HcBook[]>) {
  const repo = {
    members: vi.fn().mockResolvedValue(members),
    links: vi.fn().mockResolvedValue(links),
    saveLink: vi.fn().mockResolvedValue(undefined),
  };
  const api = { seriesBooks: vi.fn().mockResolvedValue(seriesBooks) };
  return { svc: new HardcoverSeriesGapsService(repo as never, api as never), repo, api };
}

describe('series gaps', () => {
  it('normalizes series names', () => {
    expect(seriesKey('The Expanse Series')).toBe('expanse');
    expect(seriesKey('Les Rougon-Macquart')).toBe('les rougon macquart');
    expect(seriesKey('Mistborn Saga')).toBe(seriesKey('mistborn'));
  });

  it('links a series to the Hardcover series most of its books share', () => {
    const books = new Map([
      [10, book(10, [...mistborn(1), { id: 12, name: 'The Cosmere', position: 1, count: null }])],
      [11, book(11, [{ id: 998, name: 'Mistborn', position: 1, count: 4 }])],
      [12, book(12, mistborn(2))],
    ]);
    const link = linkFromBooks('Mistborn', [member(1, 10, '1'), member(2, 11, '1'), member(3, 12, '2'), member(4, null, '3')], books);
    expect(link).toEqual({ hardcoverSeriesId: 997, hardcoverSeriesName: 'Mistborn', hardcoverCount: 3, matchedBy: 'book' });
    expect(linkFromBooks('Stormlight', [member(1, 10, '1')], books)).toBeNull();
  });

  it('adds the missing volumes of a linked series as a series shelf', async () => {
    const snap: HardcoverSnapshot = { username: null, shelves: [], books: new Map([[10, book(10, mistborn(1))]]) };
    const { svc, repo } = service(
      [member(1, 10, '1'), member(2, null, '2')],
      [],
      new Map([[997, [book(10, mistborn(1)), book(20, mistborn(2)), book(30, mistborn(3))]]]),
    );
    const result = await svc.extendSnapshot(5, 'token', snap);
    expect(result).toEqual({ filled: 1, ignored: 0 });
    expect(repo.saveLink).toHaveBeenCalledWith(5, 1, expect.objectContaining({ hardcoverSeriesId: 997, matchedBy: 'book' }));
    expect(snap.shelves).toEqual([expect.objectContaining({ kind: 'series', hardcoverId: 997, bookIds: [10, 30], positions: [1, 3] })]);
    expect([...snap.books.keys()].sort()).toEqual([10, 30]);
  });

  it('leaves Show only series alone and drops ignored ones', async () => {
    const shelf = { kind: 'series' as const, hardcoverId: 997, name: 'Mistborn', position: 1, bookIds: [10], positions: [1] };
    const snap: HardcoverSnapshot = { username: null, shelves: [shelf], books: new Map([[10, book(10, mistborn(1))]]) };
    const linked = { hardcoverSeriesId: 997, hardcoverSeriesName: 'Mistborn', hardcoverCount: 3, matchedBy: 'book' as const };
    const { svc, api } = service([member(1, 10, '1')], [{ seriesId: 1, libraryId: 5, mode: 'ignore', ...linked }], new Map());
    expect(await svc.extendSnapshot(5, 'token', snap)).toEqual({ filled: 0, ignored: 1 });
    expect(api.seriesBooks).not.toHaveBeenCalled();
    expect(snap.shelves).toEqual([]);
    expect(snap.books.size).toBe(0);

    const show = service([member(1, 10, '1')], [{ seriesId: 1, libraryId: 5, mode: 'show', ...linked }], new Map());
    const snap2: HardcoverSnapshot = { username: null, shelves: [], books: new Map([[10, book(10, mistborn(1))]]) };
    expect(await show.svc.extendSnapshot(5, 'token', snap2)).toEqual({ filled: 0, ignored: 0 });
    expect(show.repo.saveLink).not.toHaveBeenCalled();
    expect(snap2.shelves).toEqual([]);
  });

  it('keeps a manual link and fills a long series only when set to Fill', async () => {
    const long = { hardcoverSeriesId: 50, hardcoverSeriesName: 'Discworld', hardcoverCount: 101, matchedBy: 'manual' as const };
    const snap: HardcoverSnapshot = { username: null, shelves: [], books: new Map() };
    const auto = service([member(1, null, '1', 1, 'Discworld')], [{ seriesId: 1, libraryId: 5, mode: 'auto', ...long }], new Map());
    expect(await auto.svc.extendSnapshot(5, 't', snap)).toEqual({ filled: 0, ignored: 0 });
    expect(auto.repo.saveLink).not.toHaveBeenCalled();

    const fill = service(
      [member(1, null, '1', 1, 'Discworld')],
      [{ seriesId: 1, libraryId: 5, mode: 'fill', ...long }],
      new Map([[50, [book(1, []), book(2, [])]]]),
    );
    await fill.svc.extendSnapshot(5, 't', snap);
    expect(snap.shelves[0]).toMatchObject({ hardcoverId: 50, bookIds: [2], positions: [2] });
  });
});
