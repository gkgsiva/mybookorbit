import { ircMatchOf, ircQueryFor } from './hardcover-library-irc.service';
import { cleanToken, parseBook } from './hardcover-library.api';
import { detailsHashOf, metadataFor, placeholderFolder, seriesIndexOf } from './hardcover-library-sync.service';
import { folderSlug, normalizeBucketPrefix } from './hardcover-library.service';

const raw = {
  id: 386446,
  title: ' The Final Empire ',
  pages: 541,
  release_year: 2006,
  description: 'Ash falls.',
  rating: 4.4567,
  ratings_count: 9000,
  cached_tags: {
    Genre: [{ tag: 'Fantasy', count: 90 }, { tag: 'fantasy' }, { tag: 'Epic Fantasy' }, { nope: 1 }],
    Mood: [{ tag: 'adventurous' }, { tag: 'tense' }],
  },
  contributions: [{ author: { name: 'Brandon Sanderson' } }, { author: { name: 'Brandon Sanderson' } }, { author: null }],
  book_series: [
    { position: 1, series: { id: 997, name: 'Mistborn', primary_books_count: 7 } },
    { position: 1, series: { id: 997, name: 'Mistborn', primary_books_count: 7 } },
    { position: 2.5, series: { id: 12, name: 'The Cosmere', primary_books_count: null } },
    { position: 1, compilation: true, series: { id: 40, name: 'Mistborn Omnibus', primary_books_count: 2 } },
  ],
};

describe('Hardcover library helpers', () => {
  it('parses a Hardcover book row and drops repeats', () => {
    expect(parseBook(raw)).toEqual({
      id: 386446,
      title: 'The Final Empire',
      authors: ['Brandon Sanderson'],
      series: [
        { id: 997, name: 'Mistborn', position: 1 },
        { id: 12, name: 'The Cosmere', position: 2.5 },
      ],
      pages: 541,
      releaseYear: 2006,
      description: 'Ash falls.',
      rating: 4.4567,
      ratingsCount: 9000,
      genres: ['Fantasy', 'Epic Fantasy'],
      moods: ['adventurous', 'tense'],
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
        { seriesName: 'Mistborn', seriesIndex: '1', expectedBookCount: null },
        { seriesName: 'The Cosmere', seriesIndex: '2.5', expectedBookCount: null },
      ],
      genres: ['Fantasy', 'Epic Fantasy'],
      tags: ['adventurous', 'tense'],
      communityRatings: [{ provider: 'hardcover', rating: 4.46, ratingCount: 9000 }],
    });
    const plain = metadataFor({ ...parseBook(raw)!, rating: null, genres: [], moods: [] });
    expect(plain).not.toHaveProperty('genres');
    expect(plain).not.toHaveProperty('communityRatings');
    expect(metadataFor({ ...parseBook(raw)!, series: [] }).seriesMemberships).toEqual([]);
  });

  it('fingerprints the written details so a change on Hardcover is written again', () => {
    const book = parseBook(raw)!;
    expect(detailsHashOf(metadataFor(book))).toBe(detailsHashOf(metadataFor({ ...book })));
    expect(detailsHashOf(metadataFor(book))).not.toBe(detailsHashOf(metadataFor({ ...book, rating: 3.9 })));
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

describe('IRC search for a Hardcover book', () => {
  it('searches author and title without a long subtitle', () => {
    expect(ircQueryFor({ title: 'Mistborn: The Final Empire (Mistborn, #1)', authors: ['Brandon Sanderson'] })).toBe(
      'Brandon Sanderson Mistborn The Final Empire',
    );
    expect(ircQueryFor({ title: 'V2: A Novel of World War II and more', authors: ['Robert Harris'] })).toBe('Robert Harris V2');
  });

  it('scores results named like the book and rejects other books', () => {
    const matchOf = ircMatchOf({ title: 'Mistborn', authors: ['Brandon Sanderson'] });
    expect(matchOf({ bot: 'B', title: 'Brandon Sanderson - Mistborn.epub', request: '', size: null, ext: 'epub' })).toBeGreaterThanOrEqual(9.5);
    expect(matchOf({ bot: 'B', title: 'Jane Doe - Mistborn.epub', request: '', size: null, ext: 'epub' })).toBeNull();
  });
});
