import { cleanToken, parseBook } from './hardcover-library.api';
import { metadataFor, placeholderFolder, seriesIndexOf } from './hardcover-library-sync.service';
import { folderSlug, normalizeBucketPrefix } from './hardcover-library.service';

const raw = {
  id: 386446,
  title: ' The Final Empire ',
  pages: 541,
  release_year: 2006,
  description: 'Ash falls.',
  contributions: [{ author: { name: 'Brandon Sanderson' } }, { author: { name: 'Brandon Sanderson' } }, { author: null }],
  book_series: [
    { position: 1, series: { id: 997, name: 'Mistborn', primary_books_count: 7 } },
    { position: 1, series: { id: 997, name: 'Mistborn', primary_books_count: 7 } },
    { position: 2.5, series: { id: 12, name: 'The Cosmere', primary_books_count: null } },
  ],
};

describe('Hardcover library helpers', () => {
  it('parses a Hardcover book row and drops repeats', () => {
    expect(parseBook(raw)).toEqual({
      id: 386446,
      title: 'The Final Empire',
      authors: ['Brandon Sanderson'],
      series: [
        { id: 997, name: 'Mistborn', position: 1, count: 7 },
        { id: 12, name: 'The Cosmere', position: 2.5, count: null },
      ],
      pages: 541,
      releaseYear: 2006,
      description: 'Ash falls.',
    });
    expect(parseBook({ id: 1 })).toBeNull();
    expect(parseBook(null)).toBeNull();
  });

  it('turns Hardcover positions into series indexes', () => {
    expect(seriesIndexOf(3)).toBe('3');
    expect(seriesIndexOf(2.5)).toBe('2.5');
    expect(seriesIndexOf(-1)).toBeNull();
    expect(seriesIndexOf(null)).toBeNull();
  });

  it('builds the metadata written to a new book', () => {
    const dto = metadataFor(parseBook(raw)!);
    expect(dto).toMatchObject({
      title: 'The Final Empire',
      hardcoverId: '386446',
      authors: ['Brandon Sanderson'],
      publishedYear: 2006,
      pageCount: 541,
      description: 'Ash falls.',
      seriesMemberships: [
        { seriesName: 'Mistborn', seriesIndex: '1', expectedBookCount: 7 },
        { seriesName: 'The Cosmere', seriesIndex: '2.5' },
      ],
    });
  });

  it('puts each book in its own folder named by author, title and Hardcover id', () => {
    const book = { ...parseBook(raw)!, title: 'What/If? "Serious" Answers' };
    expect(placeholderFolder('/data/hc', book)).toBe('/data/hc/Brandon Sanderson/What If Serious Answers [hc386446]');
    expect(placeholderFolder('/data/hc', { ...book, authors: [] })).toContain('/Unknown author/');
  });

  it('cleans API keys and bucket folders', () => {
    expect(cleanToken('  Bearer abc.def ')).toBe('abc.def');
    expect(normalizeBucketPrefix(undefined)).toBe('');
    expect(normalizeBucketPrefix('/library/books/')).toBe('library/books/');
    expect(() => normalizeBucketPrefix('library/../x')).toThrow();
    expect(folderSlug('Siva’s Hardcover!')).toBe('sivas-hardcover');
  });
});
