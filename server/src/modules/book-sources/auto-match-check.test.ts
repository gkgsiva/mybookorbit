import { isSurely, nightOf } from './auto-match-check';
import type { WantedBook } from './book-sources.repository';
import type { FileDetails } from './bucket-file-details';
import { scoreFile } from './match-text';

const book = (title: string, author: string | null, seriesName: string | null = null, seriesIndex: string | null = null): WantedBook => ({
  bookId: 1,
  libraryId: 1,
  title,
  authors: author ? [author] : [],
  seriesName,
  seriesIndex,
});
const inside = (title: string, author: string | null, seriesName: string | null = null, seriesIndex: string | null = null): FileDetails => ({
  title,
  authors: author ? [author] : [],
  seriesName,
  seriesIndex,
  isbn: null,
});

describe('isSurely', () => {
  const dune = book('Dune', 'Frank Herbert');

  it('refuses a neighbour whose name scores well', () => {
    const key = 'in/Frank Herbert - Dune Messiah.epub';
    expect(scoreFile(dune, key)).toBeGreaterThanOrEqual(90);
    expect(isSurely(dune, key, null)).toBe(false);
    expect(isSurely(dune, key, inside('Dune Messiah', 'Frank Herbert'))).toBe(false);
  });

  it.each([
    ['in/Frank Herbert - Dune.pdf', null],
    ['in/Dune - Frank Herbert.pdf', null],
    ['in/Frank Herbert - Dune (retail).epub', inside('DUNE', 'Herbert, Frank')],
    ['in/Frank Herbert - Dune.epub', inside('Dune: A Novel', null)],
  ])('takes %s', (key, details) => {
    expect(isSurely(dune, key, details)).toBe(true);
  });

  it.each([
    ['another author inside', 'in/Frank Herbert - Dune.epub', inside('Dune', 'Somebody Else')],
    ['a second part', 'in/Frank Herbert - Dune - 02.pdf', null],
    ['a numbered title inside', 'in/Frank Herbert - Dune.epub', inside('Dune: Part 2', 'Frank Herbert')],
  ])('refuses %s', (_what, key, details) => {
    expect(isSurely(dune, key, details)).toBe(false);
  });

  it('needs an author', () => {
    expect(isSurely(book('Dune', null), 'in/Dune.epub', inside('Dune', 'Frank Herbert'))).toBe(false);
  });

  it('does not take the name of a series for a book of it', () => {
    const well = book('Mistborn: The Well of Ascension', 'Brandon Sanderson', 'Mistborn', '2');
    const key = 'in/Brandon Sanderson - Mistborn.epub';
    expect(isSurely(well, key, inside('Mistborn', 'Brandon Sanderson'))).toBe(false);
    expect(isSurely(well, key, inside('The Well of Ascension', 'Brandon Sanderson', 'Mistborn', '2.0'))).toBe(true);
    expect(isSurely(well, key, inside('Mistborn: The Well of Ascension', 'Brandon Sanderson', 'Mistborn', '1'))).toBe(false);
  });
});

describe('nightOf', () => {
  it('changes at three o clock in the time zone', () => {
    const at = (time: string) => nightOf(new Date(`2026-12-29T${time}Z`), 'UTC');
    expect(at('02:59:00')).toBe('2026-12-28');
    expect(at('03:00:00')).toBe('2026-12-29');
    expect(nightOf(new Date('2026-12-28T21:30:00Z'), 'Asia/Kolkata')).toBe('2026-12-29');
  });
});
