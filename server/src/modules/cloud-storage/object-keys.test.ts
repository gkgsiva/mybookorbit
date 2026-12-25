import { describe, expect, it } from 'vitest';

import {
  appDataKey,
  bookFolderKey,
  bookFolderName,
  contentTypeFor,
  folderName,
  isImportableBookKey,
  numberedKey,
  pathInBook,
  sanitizeKeySegment,
} from './object-keys';

describe('object keys', () => {
  it('puts a book folder inside its library folder', () => {
    expect(bookFolderKey('siva/data/', 'Science Fiction', bookFolderName(12, 'Dune', 'Frank Herbert'))).toBe(
      'siva/data/libraries/Science Fiction/Dune - Frank Herbert [12]/',
    );
    expect(bookFolderName(12, 'Dune', null)).toBe('Dune [12]');
  });

  it('makes folder names safe as a key and as a directory', () => {
    expect(folderName('Sci/Fi: "best" \\ of?')).toBe('Sci_Fi_ _best_ _ of_');
    expect(folderName('  ..hidden.. ')).toBe('hidden');
    expect(folderName('...')).toBe('Untitled');
  });

  it('shortens long titles in any script without losing the id or half a character', () => {
    for (const title of ['x'.repeat(500), 'பொன்னியின் செல்வன் '.repeat(40), '📚'.repeat(200)]) {
      const name = bookFolderName(123456, title, 'Author');
      expect(Buffer.byteLength(name)).toBeLessThanOrEqual(200);
      expect(name.endsWith(' [123456]')).toBe(true);
      expect(name).not.toContain('\ufffd');
    }
  });

  it('keeps disc folders of a book and drops everything else of the local path', () => {
    expect(pathInBook('/lib/Dune', '/lib/Dune/Dune.epub')).toBe('Dune.epub');
    expect(pathInBook('/lib/Dune', '/lib/Dune/CD 1/01.mp3')).toBe('CD 1/01.mp3');
    expect(pathInBook('/lib/Dune', '/lib/Other/a.epub')).toBe('a.epub');
    expect(pathInBook(null, '/lib/Dune/a.epub')).toBe('a.epub');
  });

  it('numbers a second file with the same name before its extension', () => {
    expect(numberedKey('a/b [1]/dune.epub', 1)).toBe('a/b [1]/dune.epub');
    expect(numberedKey('a/b [1]/dune.epub', 2)).toBe('a/b [1]/dune (2).epub');
  });

  it('strips separators and control characters from file names', () => {
    expect(sanitizeKeySegment('a/b\\c\u0001.epub')).toBe('a_b_c_.epub');
    expect(sanitizeKeySegment('..')).toBe('file');
  });

  it('keeps the extension when shortening long names', () => {
    const result = sanitizeKeySegment(`${'x'.repeat(300)}.epub`);
    expect(result.length).toBeLessThanOrEqual(180);
    expect(result.endsWith('.epub')).toBe(true);
  });

  it('mirrors app data paths with forward slashes', () => {
    expect(appDataKey('siva/data/', 'covers\\12/ebook/thumbnail.jpg')).toBe('siva/data/appdata/covers/12/ebook/thumbnail.jpg');
  });

  it('maps known extensions to content types', () => {
    expect(contentTypeFor('a.M4B')).toBe('audio/mp4');
    expect(contentTypeFor('a.unknown')).toBe('application/octet-stream');
  });

  it('imports book and audio files, not images, unknown files or folder markers', () => {
    expect(isImportableBookKey('libraries/A/B [1]/Dune.EPUB')).toBe(true);
    expect(isImportableBookKey('libraries/A/B [1]/part1.m4b')).toBe(true);
    expect(isImportableBookKey('libraries/A/B [1]/cover.jpg')).toBe(false);
    expect(isImportableBookKey('libraries/A/B [1]/notes.txt')).toBe(false);
    expect(isImportableBookKey('libraries/A/B [1]/old.epub/')).toBe(false);
  });
});
