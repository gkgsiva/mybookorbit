import { findMetadataOnlyIdentityMatches } from './metadata-only-identity';
import type { CreateMetadataOnlyBookDto } from './dto/create-metadata-only-book.dto';

const input = {
  libraryId: 1,
  title: 'The Left Hand of Darkness',
  authors: ['Ursula K. Le Guin'],
  series: { name: 'Hainish Cycle', position: '1' },
  providerIdentifiers: { goodreads: '18423', 'my-provider': 'left-hand' },
};
const sameProvider = { provider_ids: { goodreadsId: '18423' } };

function row(overrides: Record<string, unknown> = {}) {
  return {
    input_index: 0,
    book_id: 7,
    title: input.title,
    subtitle: null,
    authors: input.authors,
    series_name: null,
    series_index: null,
    published_year: null,
    isbn10: null,
    isbn13: null,
    has_files: false,
    provider_ids: {},
    external_ids: null,
    ...overrides,
  };
}

async function classify(candidate: CreateMetadataOnlyBookDto, rows: ReturnType<typeof row>[]) {
  return (await findMetadataOnlyIdentityMatches({ execute: vi.fn().mockResolvedValue({ rows }) } as never, [candidate]))[0]!;
}

describe('metadata-only identity classification', () => {
  it('confirms compatible provider and ISBN matches without confirming title alone', async () => {
    expect((await classify(input, [row({ ...sameProvider })])).matches[0]?.confirmed).toBe(true);
    expect((await classify({ ...input, isbns: ['9780441478125'] }, [row({ isbn13: '9780441478125' })])).matches[0]?.confirmed).toBe(true);
    expect((await classify(input, [row()])).matches[0]?.confirmed).toBe(false);
  });

  it('holds a similar title for the same author or series but not an unrelated author and series', async () => {
    const near = { title: `${input.title} Revised Edition` };
    expect((await classify(input, [row(near)])).matches[0]).toMatchObject({ bookId: 7, confirmed: false });
    expect((await classify(input, [row({ ...near, authors: ['Another Writer'] })])).matches).toEqual([]);
    expect((await classify(input, [row({ ...near, authors: ['Another Writer'], series_name: input.series.name })])).matches).toHaveLength(1);
    expect((await classify(input, [row({ title: 'The Left Hand of Darknes' })])).matches).toHaveLength(1);
  });

  it('uses alternate titles and holds conflicting provider or edition information for review', async () => {
    const alternate = { ...input, title: 'A different name', alternateTitles: [input.title] };
    expect((await classify(alternate, [row()])).matches).toHaveLength(1);
    expect((await classify(input, [row({ ...sameProvider, external_ids: { 'my-provider': 'other' } })])).matches[0]?.confirmed).toBe(false);
    expect((await classify({ ...input, isbns: ['9780441478125'] }, [row({ ...sameProvider, isbn13: '9780140328721' })])).matches[0]?.confirmed).toBe(
      false,
    );
    expect((await classify(input, [row({ ...sameProvider, series_name: input.series.name, series_index: '2' })])).matches[0]?.confirmed).toBe(false);
    expect((await classify({ ...input, publishedYear: 1969 }, [row({ ...sameProvider, published_year: 1975 })])).matches[0]?.confirmed).toBe(false);
    expect(
      (await classify(input, [row({ ...sameProvider, authors: Array.from({ length: 65 }, (_, i) => `Author ${i}`) })])).matches[0]?.confirmed,
    ).toBe(false);
  });

  it('distinguishes numbered volumes only when their titles and series positions agree', async () => {
    const volume = { ...input, title: 'North 1', series: { name: 'North', position: '1' } };
    expect((await classify(volume, [row({ title: 'North 2', series_name: 'North', series_index: '2' })])).matches).toEqual([]);
    expect((await classify(volume, [row({ title: 'North 2', series_name: 'North', series_index: '3' })])).matches).toHaveLength(1);
    expect((await classify(volume, [row({ title: 'North 2', series_name: 'North', series_index: '2', ...sameProvider })])).matches).toHaveLength(1);
  });

  it('keeps new ISBN-less titles eligible but fails closed when retrieval overflows', async () => {
    expect(await classify(input, [])).toEqual({ matches: [], overflow: false });
    const rows = Array.from({ length: 101 }, (_, index) => row({ book_id: index + 1 }));
    const result = await classify(input, rows);
    expect(result.overflow).toBe(true);
    expect(result.matches).toHaveLength(100);
  });

  it('includes linked editions as possible matches rather than merging them', async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [row({ ...sameProvider })] })
      .mockResolvedValueOnce({ rows: [row({ book_id: 8, title: 'Linked edition' })] });
    const [result] = await findMetadataOnlyIdentityMatches({ execute } as never, [input]);
    expect(result?.matches).toEqual([
      expect.objectContaining({ bookId: 7, confirmed: true }),
      expect.objectContaining({ bookId: 8, reasons: ['linked-edition'], confirmed: false }),
    ]);
  });

  it('lets upload adoption include an author-and-series candidate as possible without changing automatic matching', async () => {
    const candidate = { ...input, title: 'A Completely Different Title' };
    const rows = [row({ series_name: input.series.name })];
    expect((await classify(candidate, rows)).matches).toEqual([]);
    const execute = vi.fn().mockResolvedValue({ rows });
    const [result] = await findMetadataOnlyIdentityMatches({ execute } as never, [candidate], { metadataOnly: true, includeSourceOnly: true });
    expect(result?.matches).toEqual([expect.objectContaining({ bookId: 7, confirmed: false, reasons: ['author', 'series'] })]);
  });
});
