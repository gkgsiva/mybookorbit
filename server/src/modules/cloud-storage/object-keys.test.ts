import { describe, expect, it } from 'vitest';

import { appDataKey, bookFileKey, contentTypeFor, inboxPrefix, sanitizeKeySegment } from './object-keys';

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
});
