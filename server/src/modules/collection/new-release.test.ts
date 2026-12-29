import { isFullDate, mayBeNewRelease } from './new-release';

const NOW = Date.parse('2026-03-15');

describe('mayBeNewRelease', () => {
  it.each([
    ['a book out last month', { publishedDate: '2026-02-10' }, true],
    ['a book that comes out later', { publishedDate: '2027-01-05' }, true],
    ['an old book', { publishedDate: '2019-02-10' }, false],
    ['a book out seven months ago', { publishedDate: '2025-08-10', publishedYear: 2025 }, false],
    ['a year within the limit', { publishedYear: 2025 }, true],
    ['an old year', { publishedYear: 2024 }, false],
    ['a year written as a date', { publishedDate: '1999' }, false],
    ['no date at all', {}, true],
    ['a date nobody can read', { publishedDate: 'soon' }, true],
  ])('%s', (_name, candidate, expected) => {
    expect(mayBeNewRelease(candidate, NOW)).toBe(expected);
  });

  it('tells full dates from the rest', () => {
    expect(isFullDate('2026-02-10')).toBe(true);
    expect(isFullDate('2026-02')).toBe(false);
    expect(isFullDate('2026-99-99')).toBe(false);
    expect(isFullDate(null)).toBe(false);
  });
});
