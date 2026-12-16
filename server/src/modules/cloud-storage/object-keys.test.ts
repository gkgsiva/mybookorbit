import { describe, expect, it } from 'vitest';

import { appDataKey, bookFileKey, contentTypeFor, inboxPrefix, isImportableBookKey, isOwnKey, sanitizeKeySegment } from './object-keys';

describe('object keys', () => {
  it('builds collision-safe book file keys under the prefix', () => {
    expect(bookFileKey('bookorbit/', 12, 'abc-123', 'Dune.epub')).toBe('bookorbit/books/12/abc-123/Dune.epub');
  });

  it('strips separators and control characters from file names', () => {
    expect(sanitizeKeySegment('a/b\\c\u0001.epub')).toBe('a_b_c_.epub');
    expect(sanitizeKeySegment('..')).toBe('file');
  });

  it('keeps the extension when shortening long names', () => {
    const long = `${'x'.repeat(300)}.epub`;
    const result = sanitizeKeySegment(long);
    expect(result.length).toBeLessThanOrEqual(180);
    expect(result.endsWith('.epub')).toBe(true);
  });

  it('mirrors app data paths with forward slashes', () => {
    expect(appDataKey('', 'covers\\12/ebook/thumbnail.jpg')).toBe('appdata/covers/12/ebook/thumbnail.jpg');
    expect(inboxPrefix('p/', 3)).toBe('p/inbox/3/');
  });

  it('maps known extensions to content types', () => {
    expect(contentTypeFor('a.M4B')).toBe('audio/mp4');
    expect(contentTypeFor('a.unknown')).toBe('application/octet-stream');
  });

  it('imports book and audio files from a bucket folder, not images or unknown files', () => {
    expect(isImportableBookKey('ircbooks/12/Dune.EPUB')).toBe(true);
    expect(isImportableBookKey('ircbooks/12/part1.m4b')).toBe(true);
    expect(isImportableBookKey('ircbooks/12/cover.jpg')).toBe(false);
    expect(isImportableBookKey('ircbooks/12/notes.txt')).toBe(false);
  });

  it("recognizes BookOrbit's own keys with and without a prefix", () => {
    expect(isOwnKey('bookorbit/', 'bookorbit/books/1/a/b.epub')).toBe(true);
    expect(isOwnKey('bookorbit/', 'ircbooks/1/b.epub')).toBe(false);
    expect(isOwnKey('', 'books/1/a/b.epub')).toBe(true);
    expect(isOwnKey('', 'inbox/3/b.epub')).toBe(true);
    expect(isOwnKey('', 'ircbooks/1/b.epub')).toBe(false);
  });
});
