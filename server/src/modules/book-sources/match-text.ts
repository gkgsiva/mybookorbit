/**
 * Scores how well a bucket file name fits a book. Ported from the Library app's matcher
 * (ircbooks/hardcover.py result_score), which was tuned on real download names: every title word
 * (or every word of one part of a "Main: Sub" title) must appear, the author's surname too for short
 * titles, and extra words count against the file.
 */

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'of',
  'in',
  'on',
  'to',
  'for',
  'at',
  'by',
  'with',
  'from',
  'le',
  'la',
  'les',
  'der',
  'die',
  'das',
]);

export interface MatchableBook {
  title: string;
  authors: string[];
}

export function normalizeWords(value: string | null | undefined): string {
  let s = String(value ?? '').toLowerCase();
  s = s.replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ø/g, 'o');
  s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  s = s.replace(/&/g, ' and ').replace(/['’]/g, '');
  return s
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function wordSet(value: string): Set<string> {
  const normalized = normalizeWords(value);
  return new Set(normalized ? normalized.split(' ') : []);
}

function words(value: string): string[] {
  const normalized = normalizeWords(value);
  return normalized ? normalized.split(' ').filter((w) => !STOPWORDS.has(w)) : [];
}

/** Edit distance, or maxD + 1 once it is clearly larger. */
export function distance(a: string, b: string, maxD: number): number {
  if (Math.abs(a.length - b.length) > maxD) return maxD + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), prev[j] + 1, cur[j - 1] + 1);
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > maxD) return maxD + 1;
    prev = cur;
  }
  return prev[b.length];
}

const isDigits = (w: string) => /^\d+$/.test(w);

/** Is w in the set, allowing plurals and a typo or two in long words. */
export function has(set: Set<string>, w: string): boolean {
  if (set.has(w) || set.has(`${w}s`) || set.has(`${w}es`)) return true;
  if (w.length > 3 && w.endsWith('s') && set.has(w.slice(0, -1))) return true;
  if (w.length < 6 || isDigits(w)) return false;
  const maxD = w.length >= 10 ? 2 : 1;
  for (const x of set) if (x.length >= 5 && !isDigits(x) && distance(w, x, maxD) <= maxD) return true;
  return false;
}

function allIn(list: string[], set: Set<string>): boolean {
  if (list.length === 0) return false;
  const allowed = list.length >= 5 ? 1 : 0;
  let missing = 0;
  for (const w of list) {
    if (!has(set, w) && ++missing > allowed) return false;
  }
  return true;
}

export function surname(author: string): string | null {
  const comma = /^([^,]+),/.exec(author);
  const parts = normalizeWords(comma ? comma[1] : author)
    .split(' ')
    .filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].length > 2 && parts[i] !== 'jr' && parts[i] !== 'sr') return parts[i];
  }
  return parts.at(-1) ?? null;
}

function candidates(title: string): string[][] {
  const out = [words(title)];
  const split = /^(.*?)\s*:\s*(.+)$/.exec(title);
  if (split) {
    const main = words(split[1]);
    const sub = words(split[2]);
    if (main.length >= 2 || (main.length === 1 && main[0].length >= 2 && (main[0].length <= 3 || /\d/.test(main[0])))) out.push(main);
    if (sub.length >= 2) out.push(sub);
  }
  const noParens = title.replace(/\s*\([^()]*\)/g, '');
  if (noParens !== title) out.push(words(noParens));
  return out;
}

function matchingWords(book: MatchableBook, set: Set<string>): string[] | null {
  const surnames = book.authors.map(surname).filter((s): s is string => Boolean(s));
  for (const cand of candidates(book.title)) {
    if (allIn(cand, set) && (cand.length >= 3 || surnames.length === 0 || surnames.some((s) => has(set, s)))) return cand;
  }
  return null;
}

/** The file name without its folders and extension. */
export function fileStem(key: string): string {
  const name = key.split('/').pop() ?? key;
  return name.replace(/\.zip$/i, '').replace(/\.\w+$/, '');
}

/**
 * 0 to 100. A file named like the book (title and author, nothing else) scores 100, and each extra
 * word costs 5. The parent folder only helps find the author; its words are never counted as extra.
 */
export function scoreFile(book: MatchableBook, key: string): number {
  const nameWords = wordSet(fileStem(key));
  const folder = key.split('/').slice(-2, -1)[0] ?? '';
  const all = new Set([...nameWords, ...wordSet(folder)]);
  const cand = matchingWords(book, nameWords) ?? matchingWords(book, all);
  if (!cand) return 0;
  if (
    book.authors.length > 0 &&
    !book.authors.some((a) => {
      const s = surname(a);
      return s !== null && has(all, s);
    })
  ) {
    return 0;
  }
  let score = 10;
  for (const w of cand) {
    if (nameWords.has(w)) score += 0.2;
    else if (!has(all, w)) score -= 3;
  }
  const own = wordSet(`${book.title} ${book.authors.join(' ')}`);
  let extra = 0;
  for (const w of nameWords) if (!own.has(w) && !STOPWORDS.has(w) && !isDigits(w)) extra++;
  score -= Math.min(extra, 8) * 0.5;
  return Math.max(0, Math.min(100, Math.round(score * 10)));
}

const FORMAT_ORDER = ['epub', 'kepub', 'azw3', 'mobi', 'pdf'];

/** Lower is better: a reader-friendly format wins when two files of the same book score the same. */
export function formatRank(key: string): number {
  const ext = /\.(\w+)$/.exec(key)?.[1]?.toLowerCase() ?? '';
  const rank = FORMAT_ORDER.indexOf(ext === 'epub' && /\.kepub\.epub$/i.test(key) ? 'kepub' : ext);
  return rank === -1 ? FORMAT_ORDER.length : rank;
}

/** The same book in another format: same folder and same name apart from the extension. */
export function sameBook(a: string, b: string): boolean {
  const base = (key: string) => key.replace(/(\.kepub)?\.\w+$/i, '').toLowerCase();
  return base(a) === base(b);
}

export interface CandidateFile {
  key: string;
  size: number;
}

export interface ScoredFile extends CandidateFile {
  score: number;
}

/**
 * Bucket files indexed by the words of their names, so each book is only scored against files that
 * share a title word or author surname with it instead of against the whole bucket.
 */
export class BucketWordIndex {
  private readonly postings = new Map<string, number[]>();

  constructor(private readonly files: readonly CandidateFile[]) {
    files.forEach(({ key }, i) => {
      const folder = key.split('/').slice(-2, -1)[0] ?? '';
      for (const w of new Set([...wordSet(fileStem(key)), ...wordSet(folder)])) {
        if (STOPWORDS.has(w) || w.length < 2) continue;
        const list = this.postings.get(w);
        if (list) list.push(i);
        else this.postings.set(w, [i]);
      }
    });
  }

  best(book: MatchableBook, limit: number): ScoredFile[] {
    const probe = [...words(book.title), ...book.authors.map(surname).filter((s): s is string => Boolean(s))];
    const lists = probe.map((w) => this.postings.get(w) ?? []).filter((list) => list.length > 0);
    if (lists.length === 0) return [];
    // The rarest word narrows the candidates most; a typo in it is the rare miss this accepts.
    lists.sort((a, b) => a.length - b.length);
    const seen = new Set<number>();
    for (const list of lists.slice(0, 2)) for (const i of list) seen.add(i);
    const scored: ScoredFile[] = [];
    for (const i of seen) {
      const score = scoreFile(book, this.files[i].key);
      if (score > 0) scored.push({ ...this.files[i], score });
    }
    scored.sort((a, b) => b.score - a.score || formatRank(a.key) - formatRank(b.key) || a.key.localeCompare(b.key));
    return scored.slice(0, limit);
  }
}

const DEFAULT_MIN_SCORE = 90;
/** The best file must beat the runner-up by this much to be picked without a person looking. */
const CLEAR_MARGIN = 5;

/** Another format of the same file, or the same file kept in a second folder. */
function sameContent(a: CandidateFile, b: CandidateFile): boolean {
  return sameBook(a.key, b.key) || (a.size === b.size && fileStem(a.key).toLowerCase() === fileStem(b.key).toLowerCase());
}

/** The best of these ranked files when it is clearly right, else null. */
export function clearMatch(ranked: ScoredFile[]): ScoredFile | null {
  const best = ranked[0];
  if (!best || best.score < DEFAULT_MIN_SCORE) return null;
  const rival = ranked.find((file) => !sameContent(file, best));
  return rival && best.score - rival.score < CLEAR_MARGIN ? null : best;
}
