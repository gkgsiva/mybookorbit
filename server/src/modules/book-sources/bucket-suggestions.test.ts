import type { BucketFileRow } from '../../db/cloud-schema';
import type { IdentityMatch } from '../book/metadata-only-identity';
import { filesToAdd } from './bucket-book-creator.service';
import { libraryMatch } from './bucket-book-matcher.service';
import { detailsOf } from './bucket-scan.service';

const inside = { title: 'Dune', authors: ['Frank Herbert'], seriesName: null, seriesIndex: null, isbn: null };

describe('detailsOf', () => {
  it('is clear only when the inside of the file agrees with its name', () => {
    expect(detailsOf('in/Frank Herbert - Dune.epub', inside)).toMatchObject({ title: 'Dune', clear: true, insideFile: true, pending: false });
    expect(detailsOf('in/Jane Austen - Emma.epub', inside).clear).toBe(false);
    expect(detailsOf('in/Frank Herbert - Dune.pdf', null)).toMatchObject({ title: 'Dune', authors: ['Frank Herbert'], clear: false });
  });

  it('fills in from the name what the inside lacks, without calling it clear', () => {
    const unsigned = { ...inside, authors: ['Unknown'] };
    expect(detailsOf('in/Frank Herbert - Dune 01 - Dune.epub', unsigned)).toMatchObject({
      authors: ['Frank Herbert'],
      seriesName: 'Dune',
      seriesIndex: '1',
      clear: false,
    });
  });
});

describe('libraryMatch', () => {
  const match = (fields: Partial<IdentityMatch>): IdentityMatch => ({
    bookId: 1,
    title: 'Dune',
    authors: ['Frank Herbert'],
    seriesName: null,
    seriesIndex: null,
    publishedYear: null,
    hasFiles: false,
    reasons: ['title', 'author'],
    confirmed: false,
    ...fields,
  });
  const state = (...matches: IdentityMatch[]) => libraryMatch('Dune', ['Frank Herbert'], { matches, overflow: false }).state;

  it('tells the same book, a doubtful one and another one apart', () => {
    const sequel = match({ bookId: 2, title: 'Dune Messiah', reasons: ['similar-title', 'author'] });
    expect(state()).toBe('new');
    expect(state(sequel)).toBe('new');
    expect(state(sequel, match({}))).toBe('withoutFile');
    expect(state(match({ hasFiles: true }))).toBe('withFile');
    expect(state(match({ title: 'Dune: A Novel', reasons: ['similar-title', 'author'] }))).toBe('similar');
    expect(state(match({ authors: [], reasons: ['title'] }))).toBe('similar');
    expect(state(match({ authors: ['Somebody Else'], reasons: ['title'] }))).toBe('new');
    expect(state(match({}), match({ bookId: 3 }))).toBe('similar');
  });
});

describe('filesToAdd', () => {
  const files = ['a.epub', 'b.epub', 'c.mobi', 'd.pdf'].map((objectKey) => ({ objectKey }) as BucketFileRow);
  const keys = (allowed: string[], all: boolean) => filesToAdd(files, allowed, all).map((file) => file.objectKey);

  it('takes the best file, or one of each format, among those the library accepts', () => {
    expect(keys([], false)).toEqual(['a.epub']);
    expect(keys([], true)).toEqual(['a.epub', 'c.mobi', 'd.pdf']);
    expect(keys(['pdf', 'mobi'], false)).toEqual(['c.mobi']);
    expect(keys(['cbz'], true)).toEqual([]);
  });
});
