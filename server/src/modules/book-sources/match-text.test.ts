import { BucketWordIndex, fileStem, formatRank, normalizeWords, sameBook, scoreFile, surname, clearMatch } from './match-text';

const mistborn = { title: 'Mistborn: The Final Empire', authors: ['Brandon Sanderson'] };

const indexOf = (...keys: string[]) => new BucketWordIndex(keys.map((key, size) => ({ key, size })));

describe('match-text', () => {
  it('normalizes accents, apostrophes and punctuation', () => {
    expect(normalizeWords("Les Misérables: Fantine's Story")).toBe('les miserables fantines story');
  });

  it('takes the surname from either name order', () => {
    expect(surname('Brandon Sanderson')).toBe('sanderson');
    expect(surname('Sanderson, Brandon')).toBe('sanderson');
    expect(surname('Martin Luther King Jr')).toBe('king');
  });

  it('drops folders and the extension from a key', () => {
    expect(fileStem('books/Mistborn/Brandon Sanderson - The Final Empire.epub')).toBe('Brandon Sanderson - The Final Empire');
  });

  it('scores a file named after the book 100', () => {
    expect(scoreFile(mistborn, 'Mistborn/Brandon Sanderson - Mistborn The Final Empire.epub')).toBe(100);
  });

  it('accepts either part of a "Main: Sub" title', () => {
    expect(scoreFile(mistborn, 'Sanderson - The Final Empire.epub')).toBeGreaterThanOrEqual(90);
  });

  it('finds the author in the folder name', () => {
    expect(
      scoreFile({ title: 'The Way of Kings', authors: ['Brandon Sanderson'] }, 'Brandon Sanderson/The Way of Kings.epub'),
    ).toBeGreaterThanOrEqual(90);
  });

  it('refuses a file by another author', () => {
    expect(scoreFile(mistborn, 'Jane Doe - Mistborn The Final Empire.epub')).toBe(0);
  });

  it('refuses a file missing a title word', () => {
    expect(scoreFile({ title: 'The Well of Ascension', authors: ['Brandon Sanderson'] }, 'Sanderson - The Final Empire.epub')).toBe(0);
  });

  it('lowers the score for extra words', () => {
    const plain = scoreFile(mistborn, 'Brandon Sanderson - The Final Empire.epub');
    const noisy = scoreFile(mistborn, 'Brandon Sanderson - The Final Empire Trilogy Boxed Set Omnibus.epub');
    expect(noisy).toBeGreaterThan(0);
    expect(noisy).toBeLessThan(plain);
  });

  it('does not match a one-word main title alone, which would also fit the next book', () => {
    expect(scoreFile(mistborn, 'Brandon Sanderson - Mistborn.epub')).toBe(0);
  });

  it('tolerates a typo in a long word', () => {
    expect(scoreFile({ title: 'Assassins Apprentice', authors: ['Robin Hobb'] }, 'Robin Hobb - Assasins Apprentice.epub')).toBeGreaterThan(0);
  });

  it('puts EPUB first among formats of the same file', () => {
    const index = indexOf('S/Brandon Sanderson - The Final Empire.pdf', 'S/Brandon Sanderson - The Final Empire.epub');
    expect(index.best(mistborn, 2).map((s) => s.key)).toEqual([
      'S/Brandon Sanderson - The Final Empire.epub',
      'S/Brandon Sanderson - The Final Empire.pdf',
    ]);
    expect(sameBook('S/A.epub', 'S/a.pdf')).toBe(true);
    expect(sameBook('S/A.epub', 'T/A.epub')).toBe(false);
    expect(formatRank('x.kepub.epub')).toBeGreaterThan(formatRank('x.epub'));
  });

  it('ranks the right file first among many', () => {
    const index = indexOf(
      'Sanderson/Mistborn - The Well of Ascension.epub',
      'Sanderson/Mistborn - The Final Empire.epub',
      'Sanderson/Mistborn - The Hero of Ages.epub',
      'Hobb/Assassins Apprentice.epub',
    );
    const [best] = index.best(mistborn, 3);
    expect(best?.key).toBe('Sanderson/Mistborn - The Final Empire.epub');
    expect(index.best({ title: 'Unrelated Book', authors: ['Nobody'] }, 3)).toEqual([]);
  });

  describe('clearMatch', () => {
    const ranked = (...files: [key: string, size: number, score: number][]) => files.map(([key, size, score]) => ({ key, size, score }));

    it('takes the best file when nothing else comes close', () => {
      expect(clearMatch(ranked(['a/Dune.epub', 10, 100], ['a/Dune Messiah.epub', 11, 70]))?.key).toBe('a/Dune.epub');
    });

    it('leaves a book alone when the best file is a poor fit or another file is as good', () => {
      expect(clearMatch([])).toBeNull();
      expect(clearMatch(ranked(['a/Dune.epub', 10, 85]))).toBeNull();
      expect(clearMatch(ranked(['a/Dune.epub', 10, 100], ['b/Dune (1965).epub', 99, 98]))).toBeNull();
    });

    it('does not count another format or a second copy as a rival', () => {
      expect(clearMatch(ranked(['a/Dune.epub', 10, 100], ['a/Dune.pdf', 50, 100], ['old/dune.epub', 10, 100]))?.key).toBe('a/Dune.epub');
    });
  });
});
