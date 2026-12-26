import * as unzipper from 'unzipper';

/**
 * The results file IRC search bots send back after an @search. Every downloadable entry is a line
 *
 *     !BotName Author - Title.epub  ::INFO:: 1.2MB
 *
 * and asking for the book means sending everything before "::INFO::" to the channel. Ported from
 * the Library app's results.py.
 */
export interface IrcResult {
  bot: string;
  title: string;
  request: string;
  size: string | null;
  ext: string | null;
}

const SIZE = /::INFO::\s*([\d.,]+\s*[KMGkmg]?[Bb]?)/;
const ARCHIVES = new Set(['rar', '7z']);

/** UTF-8, or Latin-1 when the bytes are not valid UTF-8. */
export function toText(data: Buffer): string {
  const body = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf ? data.subarray(3) : data;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return body.toString('latin1');
  }
}

export function parseResults(text: string): IrcResult[] {
  const entries: IrcResult[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('!')) continue;
    const request = line
      .replace(/\s*::INFO::.*$/, '')
      .replace(/\s*::HASH::.*$/, '')
      .trim();
    const m = /^!(\S+)\s+(.+)$/.exec(request);
    if (!m || seen.has(request)) continue;
    seen.add(request);
    const title = m[2]!;
    entries.push({
      bot: m[1]!,
      title,
      request,
      size: SIZE.exec(line)?.[1]?.trim() ?? null,
      ext: /\.(\w+)$/.exec(title)?.[1]?.toLowerCase() ?? null,
    });
  }
  return entries;
}

/** A results file as received over DCC: plain text, or a zip holding a .txt. */
export async function parseResultsFile(data: Buffer): Promise<IrcResult[]> {
  if (data[0] === 0x50 && data[1] === 0x4b) {
    const zip = await unzipper.Open.buffer(data);
    const files = zip.files.filter((f) => f.type === 'File');
    const txt = files.find((f) => f.path.toLowerCase().endsWith('.txt')) ?? files[0];
    if (!txt) throw new Error('The results archive is empty');
    return parseResults(toText(await txt.buffer()));
  }
  return parseResults(toText(data));
}

/** The format of the book in an entry: "Title.epub.zip" counts as epub. */
export function bookExt(entry: Pick<IrcResult, 'ext' | 'title'>): string | null {
  if (entry.ext === 'zip') return /\.(\w+)\.zip$/i.exec(entry.title)?.[1]?.toLowerCase() ?? entry.ext;
  return entry.ext;
}

/** "1.2MB", "950,3 KB" or "12345" in bytes, or null. */
export function sizeBytes(size: string | null): number | null {
  if (!size) return null;
  const m = /([\d.]+)\s*([KMGkmg]?)/.exec(size.replace(',', '.'));
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  const mult = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[m[2]!.toLowerCase() as 'k' | 'm' | 'g'] ?? 1;
  return Math.round(num * mult);
}

/** 1 for the first preferred format, after the preferred ones for others, 1000 for archives. */
export function formatRank(entry: Pick<IrcResult, 'ext' | 'title'>, prefs: string[]): number {
  const ext = bookExt(entry);
  if (ext && ARCHIVES.has(ext)) return 1000;
  const at = ext ? prefs.indexOf(ext) : -1;
  return at >= 0 ? at + 1 : prefs.length + 1;
}

/** The result's name without its extension(s). */
export function nameOf(entry: Pick<IrcResult, 'title'>): string {
  return entry.title.replace(/\.zip$/i, '').replace(/\.\w+$/, '');
}
