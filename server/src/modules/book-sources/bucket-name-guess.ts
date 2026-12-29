import { createHash } from 'crypto';

import { parseSeriesIndex } from '@bookorbit/types';

import { fileStem, normalizeWords, surname } from './match-text';

export interface BookGuess {
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesIndex: string | null;
}

const TRAILING_NOTE = /\s*(?:\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\})\s*$/;
const NUMBERED_SERIES = /^[[(]?\s*(.+?)[\s,]+(?:#|book\s+|vol(?:ume)?\.?\s*)?(\d+(?:\.\d+)?)\s*[\])]?$/i;
const CALIBRE_FOLDER = /^(.+) \(\d+\)$/;

function cleanStem(key: string): string {
  let stem = fileStem(key)
    .replace(/\.kepub$/i, '')
    .replace(/_+/g, ' ');
  if (!stem.includes(' ')) stem = stem.replace(/\.+/g, ' ');
  stem = stem.replace(/\s+/g, ' ').trim();
  for (;;) {
    const shorter = stem.replace(TRAILING_NOTE, '').trim();
    if (shorter === stem || shorter === '') return stem;
    stem = shorter;
  }
}

/** "Le Guin, Ursula K." becomes "Ursula K. Le Guin"; "A & B" becomes two names. */
export function splitAuthors(text: string): string[] {
  return text
    .split(/\s*(?:&|;)\s*/)
    .flatMap((name) => {
      const parts = name.split(/\s*,\s*/).filter(Boolean);
      if (parts.length !== 2) return parts;
      const looksLikeTwoNames = parts.every((part) => part.includes(' ')) && !/^(?:\S+\.?\s*)+\.$/.test(parts[1]);
      return looksLikeTwoNames ? parts : [`${parts[1]} ${parts[0]}`];
    })
    .map((name) => name.trim())
    .filter(Boolean);
}

export function authorKey(name: string): string {
  return normalizeWords(name) || name.trim().toLowerCase();
}

/**
 * The book a file name describes. Names follow "Author - Title", "Author - Series 03 - Title" or
 * Calibre's "Author/Title (12)/Title - Author"; `knownAuthors` (as `authorKey`) settles which side of
 * the dash is the author. A guess: a person checks it before a book is made from it.
 */
export function guessFromName(key: string, knownAuthors: ReadonlySet<string> = new Set()): BookGuess {
  const stem = cleanStem(key);
  const folders = key.split('/').slice(0, -1);
  const parts = stem
    .split(/\s+[-–—]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const none = { seriesName: null, seriesIndex: null };
  const calibreTitle = CALIBRE_FOLDER.exec(folders.at(-1) ?? '')?.[1];
  const calibreAuthor = calibreTitle ? folders.at(-2) : undefined;
  if (calibreTitle && calibreAuthor) {
    const suffix = ` - ${calibreAuthor}`;
    const title = stem.endsWith(suffix) ? stem.slice(0, -suffix.length) : calibreTitle;
    return { title, authors: splitAuthors(calibreAuthor), ...none };
  }

  if (parts.length < 2) {
    const by = /^(.+) by (\S+ .+)$/i.exec(stem);
    return by ? { title: by[1], authors: splitAuthors(by[2]), ...none } : { title: stem, authors: [], ...none };
  }

  const folderNames = new Set(folders.slice(-2).map(authorKey));
  const isAuthor = (text: string) => splitAuthors(text).some((name) => knownAuthors.has(authorKey(name)) || folderNames.has(authorKey(name)));
  const first = parts[0];
  const last = parts.at(-1)!;
  const authorLast = isAuthor(last) && !isAuthor(first);
  const authors = splitAuthors(authorLast ? last : first);
  const rest = authorLast ? parts.slice(0, -1) : parts.slice(1);
  const series = rest.length > 1 ? NUMBERED_SERIES.exec(rest[0]) : null;
  const seriesIndex = series ? parseSeriesIndex(series[2].replace(/^0+(?=\d)/, '')) : null;
  if (series && seriesIndex) return { title: rest.slice(1).join(' - '), authors, seriesName: series[1].trim(), seriesIndex };
  return { title: rest.join(' - '), authors, ...none };
}

/** Letters and digits of any script, so titles that are not in Latin letters stay apart. */
function titleKey(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/** The same for every file of one book: its title and the surname of its first author. */
export function workIdOf(title: string, authors: string[]): string {
  const author = authors[0] ? (surname(authors[0]) ?? titleKey(authors[0])) : '';
  return createHash('md5')
    .update(`${titleKey(title) || title}|${author}`)
    .digest('hex');
}

/** The same title but for case, accents and punctuation. */
export function isSameTitle(a: string, b: string): boolean {
  return titleKey(a) === titleKey(b);
}

/** The whole title and the parts around a colon, comma, dash or bracket. */
function titleParts(title: string): Set<string> {
  return new Set([title, ...title.split(/\s*[:;,()[\]]\s*|\s+[-–—]\s+/)].map(titleKey).filter(Boolean));
}

/**
 * Whether two titles may name one book: equal, or one is the main title or subtitle of the other.
 * "Dune" and "Dune: A Novel" may; "Dune" and "Dune Messiah" are two books.
 */
export function mayBeSameTitle(a: string, b: string): boolean {
  return titleParts(b).has(titleKey(a)) || titleParts(a).has(titleKey(b));
}
