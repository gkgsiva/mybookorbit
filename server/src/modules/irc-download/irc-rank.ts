import { bookExt, formatRank, nameOf, sizeBytes, type IrcResult } from './irc-results';

/**
 * Chooses which IRC result to download, with the reasons, so the page can show why it picked a file
 * and let you pick another. Ported from the Library app's pick.py, without its bot health history.
 */
export interface RankInfo {
  score: number;
  /** 0 to 10: how well the result's name fits the book or the words searched for. */
  match: number;
  why: string[];
  warn: string[];
}

const MIN_BYTES: Record<string, number> = {
  epub: 20 * 1024,
  mobi: 20 * 1024,
  azw3: 20 * 1024,
  azw: 20 * 1024,
  fb2: 15 * 1024,
  pdf: 40 * 1024,
  djvu: 40 * 1024,
  cbz: 100 * 1024,
  cbr: 100 * 1024,
  txt: 4 * 1024,
};
const TEXT_FORMATS = new Set(['epub', 'mobi', 'azw3', 'azw', 'fb2', 'txt', 'rtf', 'lit']);
const EBOOK_FORMATS = new Set(['epub', 'mobi', 'azw3', 'azw', 'fb2']);
const HUGE_BYTES = 60 * 1048576;
const USUAL_MAX_BYTES = 5 * 1048576;
const LARGE_BYTES = 10 * 1048576;
const MULTI_BOOK_WORDS = ['box set', 'boxed set', 'boxset', 'omnibus', 'complete collection', 'complete series', 'trilogy', 'bundle', 'anthology'];
const PARTIAL_WORDS = [
  'abridged',
  'sample',
  'excerpt',
  'preview',
  'summary',
  'study guide',
  'sparknotes',
  'cliffsnotes',
  'workbook',
  'teaser',
  'condensed',
];
export const MIN_MATCH = 6;

export function normalize(value: string): string {
  return (value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), prev[j]! + 1, cur[j - 1]! + 1);
      cur.push(v);
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Is w in the set, allowing plurals and a small typo in long words. */
export function hasWord(words: Set<string>, w: string): boolean {
  if (words.has(w) || words.has(`${w}s`) || words.has(`${w}es`)) return true;
  if (w.length > 3 && w.endsWith('s') && words.has(w.slice(0, -1))) return true;
  if (w.length < 6 || /^\d+$/.test(w)) return false;
  const max = w.length >= 10 ? 2 : 1;
  return [...words].some((x) => x.length >= 5 && !/^\d+$/.test(x) && distance(w, x, max) <= max);
}

/** Share of the searched words found in the result, times 10. */
export function matchScore(query: string, entry: IrcResult): number {
  const wanted = normalize(query)
    .split(' ')
    .filter((w) => w.length > 1);
  if (wanted.length === 0) return 10;
  const words = new Set(normalize(`${nameOf(entry)} ${entry.bot}`).split(' '));
  return (wanted.filter((w) => hasWord(words, w)).length / wanted.length) * 10;
}

function sizeText(n: number): string {
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

const ordinal = (n: number) => ({ 1: '1st', 2: '2nd', 3: '3rd' })[n] ?? `${n}th`;

export interface RankOptions {
  query: string;
  prefs: string[];
  /** For a search made for a known book: its title, and a 0 to 10 match per result (null leaves it out). */
  book?: { title: string; matchOf: (entry: IrcResult) => number | null };
  online?: (bot: string) => boolean | null;
  blocked?: string[];
}

/** Every result scored, best first, as [index into entries, info]. */
export function rankResults(entries: IrcResult[], options: RankOptions): [number, RankInfo][] {
  const blocked = new Set((options.blocked ?? []).map((b) => b.toLowerCase()));
  const several = MULTI_BOOK_WORDS.some((w) => ` ${normalize(`${options.book?.title ?? ''} ${options.query}`)} `.includes(` ${w} `));
  const scored: { i: number; e: IrcResult; match: number; online: boolean | null; info: RankInfo }[] = [];
  const sizes: number[] = [];
  entries.forEach((e, i) => {
    if (blocked.has(e.bot.toLowerCase())) return;
    const match = options.book ? options.book.matchOf(e) : matchScore(options.query, e);
    if (match === null) return;
    scored.push({ i, e, match, online: options.online?.(e.bot) ?? null, info: { score: 0, match, why: [], warn: [] } });
    const n = sizeBytes(e.size);
    if (n !== null) sizes.push(n);
  });
  sizes.sort((a, b) => a - b);
  const median = sizes.length >= 3 ? sizes[Math.ceil(sizes.length / 2) - 1]! : null;

  for (const s of scored) {
    const { e, info } = s;
    const { why, warn } = info;
    let score = s.match * 1.5;
    if (s.match >= 10) why.push(options.book ? 'title and author match' : 'has every word searched for');
    else if (s.match >= 8) why.push(options.book ? 'title matches, some extra words' : 'has most words searched for');
    else if (s.match >= MIN_MATCH && !options.book) why.push('has most words searched for');
    else warn.push(options.book ? 'title only partly matches' : 'few of the words searched for');

    const ext = bookExt(e);
    const r = formatRank(e, options.prefs);
    if (r >= 1000) {
      score -= 20;
      warn.push(`${(ext ?? '?').toUpperCase()} archive: needs unpacking before reading`);
    } else if (r <= options.prefs.length) {
      score += Math.max(0, 3 - (r - 1) * 0.75);
      why.push(`${(ext ?? '?').toUpperCase()}: your ${ordinal(r)} format`);
    } else {
      why.push(`${(ext ?? '?').toUpperCase()}: not one of your formats`);
    }

    const n = sizeBytes(e.size);
    const minBytes = MIN_BYTES[ext ?? ''];
    if (n !== null && minBytes && n < minBytes) {
      score -= 4;
      warn.push(`only ${sizeText(n)}: may be broken or a sample`);
    } else if (n !== null && median && median >= 200 * 1024 && n < median * 0.2 && TEXT_FORMATS.has(ext ?? '')) {
      score -= 2;
      warn.push(`much smaller than other copies (${sizeText(n)})`);
    } else if (n !== null && TEXT_FORMATS.has(ext ?? '') && n > HUGE_BYTES) {
      score -= 1.5;
      warn.push(`very large for a book (${sizeText(n)})`);
    }
    if (n !== null && EBOOK_FORMATS.has(ext ?? '') && !several) {
      if (n > LARGE_BYTES) {
        score -= 3;
        if (!warn.some((w) => w.includes('very large'))) warn.push(`very large for an ebook (${sizeText(n)}): may be a box set or the wrong file`);
      } else if (n > USUAL_MAX_BYTES) score -= (1.5 * (n - USUAL_MAX_BYTES)) / (LARGE_BYTES - USUAL_MAX_BYTES);
    }

    const hay = ` ${normalize(nameOf(e))} `;
    const own = ` ${normalize(options.book?.title ?? '')} `;
    const partial = PARTIAL_WORDS.find((w) => hay.includes(` ${w} `) && !own.includes(` ${w} `));
    if (partial) {
      score -= 5;
      warn.push(`looks like ${/^[aeiou]/.test(partial) ? 'an' : 'a'} ${partial}, not the full book`);
    }
    if (hay.includes(' retail ')) {
      score += 0.5;
      why.push('retail copy');
    }
    if (s.online === false) {
      score -= 6;
      warn.push('bot is not in the channel');
    }
    info.score = Math.round(score * 100) / 100;
    info.match = Math.round(s.match * 100) / 100;
  }
  scored.sort((a, b) => b.info.score - a.info.score || a.i - b.i);
  return scored.map((s) => [s.i, s.info]);
}

/** True when a person should look before this pick is downloaded. */
export function unsure(info: RankInfo | undefined): boolean {
  return !info || info.warn.length > 0 || info.match < 9.5;
}
