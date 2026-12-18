import { BadGatewayException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';

const ENDPOINT = 'https://api.hardcover.app/v1/graphql';
/** Hardcover allows about 60 requests a minute. */
const MIN_GAP_MS = 1100;
const MAX_RETRIES = 3;
const TIMEOUT_MS = 30_000;
const PAGE = 500;
const LIST_BATCH = 5;
const SERIES_BATCH = 8;

export const HC_STATUS = { WANT_TO_READ: 1, READING: 2, READ: 3, PAUSED: 4, DNF: 5 } as const;

export interface HcSeriesRef {
  id: number;
  name: string;
  position: number | null;
  /** Books the series counts on Hardcover (whole-number positions). */
  count: number | null;
}

export interface HcBook {
  id: number;
  title: string;
  authors: string[];
  series: HcSeriesRef[];
  pages: number | null;
  releaseYear: number | null;
  description: string | null;
  /** Average rating on Hardcover, 0 to 5. */
  rating: number | null;
  ratingsCount: number | null;
  genres: string[];
  moods: string[];
}

export interface HcList {
  id: number;
  name: string;
}

export interface HcSeries {
  id: number;
  name: string;
  count: number | null;
}

const BOOK_FIELDS = `
  id title pages release_year description rating ratings_count cached_tags
  contributions { author { name } }
  book_series { position series { id name primary_books_count } }`;

const ME_QUERY = `query HclMe { me { id username lists(order_by: {name: asc}) { id name } } }`;

const SERIES_QUERY = `query HclSeries {
  me {
    follows { series { id name primary_books_count } }
    user_books(where: {status_id: {_in: [2, 3]}}) { book { book_series { series { id name primary_books_count } } } }
  }
}`;

const STATUS_BOOKS_QUERY = `query HclStatusBooks($statuses: [Int!], $limit: Int!, $offset: Int!) {
  me { user_books(where: {status_id: {_in: $statuses}}, order_by: {id: asc}, limit: $limit, offset: $offset) { status_id book {${BOOK_FIELDS} } } }
}`;

const USER_STATUSES_QUERY = `query HclStatuses($limit: Int!, $offset: Int!) {
  me { user_books(order_by: {id: asc}, limit: $limit, offset: $offset) { book_id status_id } }
}`;

const LISTS_BOOKS_QUERY = `query HclListsBooks($ids: [Int!], $limit: Int!, $offset: Int!) {
  lists(where: {id: {_in: $ids}}) { id list_books(order_by: {position: asc}, limit: $limit, offset: $offset) { position book {${BOOK_FIELDS} } } }
}`;

const SERIES_BOOKS_QUERY = `query HclSeriesBooks($ids: [Int!]) {
  series(where: {id: {_in: $ids}}) {
    id name
    book_series(
      where: {position: {_is_null: false}, compilation: {_eq: false}, book: {canonical_id: {_is_null: true}}}
      order_by: [{position: asc}, {book: {users_count: desc}}]
    ) { position book {${BOOK_FIELDS} } }
  }
}`;

const SERIES_SEARCH_QUERY = `query HclSeriesSearch($name: String!, $limit: Int!) {
  series(where: {name: {_ilike: $name}}, order_by: {books_count: desc}, limit: $limit) {
    id name primary_books_count
    book_series(where: {position: {_is_null: false}}, order_by: {position: asc}, limit: 1) { book { contributions { author { name } } } }
  }
}`;

const SERIES_INFO_QUERY = `query HclSeriesInfo($ids: [Int!]) { series(where: {id: {_in: $ids}}) { id name primary_books_count } }`;

type Row = Record<string, unknown>;

const asRow = (v: unknown): Row | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : null);
const asRows = (v: unknown): Row[] => (Array.isArray(v) ? v.map(asRow).filter((r): r is Row => r !== null) : []);
const asNum = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const asStr = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
/** Hasura answers `me` as an array with one row. */
const meRow = (data: Row): Row => {
  const me = Array.isArray(data.me) ? asRow(data.me[0]) : asRow(data.me);
  if (!me) throw new UnauthorizedException('Hardcover did not recognise this API key');
  return me;
};

function seriesRef(raw: unknown, position: unknown): HcSeriesRef | null {
  const series = asRow(raw);
  const id = asNum(series?.id);
  const name = asStr(series?.name);
  if (id === null || !name) return null;
  return { id, name, position: asNum(position), count: asNum(series?.primary_books_count) };
}

const MAX_TAGS = 10;

/** Tag names of one kind ("Genre", "Mood") from a book's cached_tags, most used first. */
export function tagNames(cachedTags: unknown, kind: string): string[] {
  const names: string[] = [];
  for (const entry of asRows(asRow(cachedTags)?.[kind])) {
    const name = asStr(entry.tag)?.trim();
    if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
    if (names.length >= MAX_TAGS) break;
  }
  return names;
}

export function parseBook(raw: unknown): HcBook | null {
  const row = asRow(raw);
  const id = asNum(row?.id);
  const title = asStr(row?.title);
  if (!row || id === null || !title) return null;
  const authors: string[] = [];
  for (const c of asRows(row.contributions)) {
    const name = asStr(asRow(c.author)?.name);
    if (name && !authors.includes(name)) authors.push(name);
  }
  const series: HcSeriesRef[] = [];
  for (const bs of asRows(row.book_series)) {
    const ref = seriesRef(bs.series, bs.position);
    if (ref && !series.some((s) => s.id === ref.id)) series.push(ref);
  }
  return {
    id,
    title: title.trim(),
    authors,
    series,
    pages: asNum(row.pages),
    releaseYear: asNum(row.release_year),
    description: asStr(row.description),
    rating: asNum(row.rating),
    ratingsCount: asNum(row.ratings_count),
    genres: tagNames(row.cached_tags, 'Genre'),
    moods: tagNames(row.cached_tags, 'Mood'),
  };
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function cleanToken(token: string): string {
  const trimmed = token.trim();
  return /^bearer\s+/i.test(trimmed) ? trimmed.replace(/^bearer\s+/i, '').trim() : trimmed;
}

/** A small Hardcover GraphQL client for reading an account's lists, shelves and series. Read-only. */
@Injectable()
export class HardcoverLibraryApi {
  private readonly logger = new Logger(HardcoverLibraryApi.name);
  private nextSlot = 0;

  /** Spaces requests out across the whole process, so parallel jobs still stay under the limit. */
  private async throttle(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + MIN_GAP_MS;
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  }

  async query<T extends Row>(token: string, query: string, variables: Row = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await this.throttle();
      let response: Response;
      try {
        response = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cleanToken(token)}`, 'User-Agent': 'BookOrbit Hardcover Library' },
          body: JSON.stringify({ query, variables }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err) {
        if (attempt < MAX_RETRIES) continue;
        throw new BadGatewayException(`Hardcover cannot be reached: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (response.status === 429 && attempt < MAX_RETRIES) {
        const wait = Number(response.headers.get('retry-after')) * 1000 || 2 ** (attempt + 1) * 1000;
        this.logger.warn(`[hardcover_library.api] attempt=${attempt} backoffMs=${wait} - rate limited, backing off`);
        await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 60_000)));
        continue;
      }
      if (response.status === 401 || response.status === 403) throw new UnauthorizedException('Hardcover did not accept this API key');
      if (!response.ok) throw new BadGatewayException(`Hardcover answered HTTP ${response.status}`);
      const json = (await response.json()) as { data?: T; errors?: { message?: string }[] };
      if (json.errors?.length) {
        const message = json.errors[0]?.message ?? 'unknown error';
        this.logger.warn(`[hardcover_library.api] [fail] errorClass=GraphQLError error="${sanitizeLogValue(message)}" - Hardcover query failed`);
        if (/jwt|token|auth/i.test(message)) throw new UnauthorizedException('Hardcover did not accept this API key');
        throw new BadGatewayException(`Hardcover error: ${message}`);
      }
      return (json.data ?? {}) as T;
    }
  }

  async me(token: string): Promise<{ username: string | null; lists: HcList[] }> {
    const me = meRow(await this.query(token, ME_QUERY));
    const lists: HcList[] = [];
    for (const l of asRows(me.lists)) {
      const id = asNum(l.id);
      const name = asStr(l.name);
      if (id !== null && name) lists.push({ id, name });
    }
    return { username: asStr(me.username), lists };
  }

  /** Series the account follows, and series of books it is reading or has read (not counting followed ones). */
  async series(token: string): Promise<{ followed: HcSeries[]; read: HcSeries[] }> {
    const me = meRow(await this.query(token, SERIES_QUERY));
    const seen = new Set<number>();
    const take = (raw: unknown, into: HcSeries[]) => {
      const ref = seriesRef(raw, null);
      if (ref && !seen.has(ref.id)) {
        seen.add(ref.id);
        into.push({ id: ref.id, name: ref.name, count: ref.count });
      }
    };
    const followed: HcSeries[] = [];
    const read: HcSeries[] = [];
    for (const f of asRows(me.follows)) take(f.series, followed);
    for (const ub of asRows(me.user_books)) for (const bs of asRows(asRow(ub.book)?.book_series)) take(bs.series, read);
    const byName = (a: HcSeries, b: HcSeries) => a.name.localeCompare(b.name);
    return { followed: followed.sort(byName), read: read.sort(byName) };
  }

  /** Books on the given reading-status shelves, with the status of each. */
  async statusBooks(token: string, statuses: number[]): Promise<{ status: number; book: HcBook }[]> {
    const out: { status: number; book: HcBook }[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const me = meRow(await this.query(token, STATUS_BOOKS_QUERY, { statuses, limit: PAGE, offset }));
      const rows = asRows(me.user_books);
      for (const ub of rows) {
        const book = parseBook(ub.book);
        const status = asNum(ub.status_id);
        if (book && status !== null) out.push({ status, book });
      }
      if (rows.length < PAGE) return out;
    }
  }

  /** The account's reading status of every book it has a status for, by Hardcover book id. */
  async statuses(token: string): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    for (let offset = 0; ; offset += PAGE) {
      const rows = asRows(meRow(await this.query(token, USER_STATUSES_QUERY, { limit: PAGE, offset })).user_books);
      for (const ub of rows) {
        const bookId = asNum(ub.book_id);
        const status = asNum(ub.status_id);
        if (bookId !== null && status !== null) out.set(bookId, status);
      }
      if (rows.length < PAGE) return out;
    }
  }

  /** The books of each list, in list order. */
  async listBooks(token: string, ids: number[]): Promise<Map<number, HcBook[]>> {
    const out = new Map<number, HcBook[]>(ids.map((id) => [id, []]));
    for (const batch of chunks(ids, LIST_BATCH)) {
      let pending = batch;
      for (let offset = 0; pending.length > 0; offset += PAGE) {
        const data = await this.query(token, LISTS_BOOKS_QUERY, { ids: pending, limit: PAGE, offset });
        const full: number[] = [];
        for (const list of asRows(data.lists)) {
          const id = asNum(list.id);
          if (id === null) continue;
          const rows = asRows(list.list_books);
          const books = out.get(id) ?? [];
          for (const lb of rows) {
            const book = parseBook(lb.book);
            if (book && !books.some((b) => b.id === book.id)) books.push(book);
          }
          out.set(id, books);
          if (rows.length === PAGE) full.push(id);
        }
        pending = full;
      }
    }
    return out;
  }

  /** The primary books of each series (whole-number positions, one book per position), in order. */
  async seriesBooks(token: string, ids: number[]): Promise<Map<number, HcBook[]>> {
    const out = new Map<number, HcBook[]>();
    for (const batch of chunks(ids, SERIES_BATCH)) {
      const data = await this.query(token, SERIES_BOOKS_QUERY, { ids: batch });
      for (const series of asRows(data.series)) {
        const id = asNum(series.id);
        if (id === null) continue;
        const books: HcBook[] = [];
        const positions = new Set<number>();
        for (const bs of asRows(series.book_series)) {
          const position = asNum(bs.position);
          if (position === null || !Number.isInteger(position) || positions.has(position)) continue;
          const book = parseBook(bs.book);
          if (!book) continue;
          positions.add(position);
          books.push(book);
        }
        out.set(id, books);
      }
    }
    return out;
  }

  /** Hardcover series named like this (exact name first, then names containing it), with an author to tell them apart. */
  async searchSeries(token: string, name: string): Promise<{ id: number; name: string; count: number | null; author: string | null }[]> {
    const escaped = name.replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const found = new Map<number, { id: number; name: string; count: number | null; author: string | null }>();
    for (const pattern of [escaped, `%${escaped}%`]) {
      const data = await this.query(token, SERIES_SEARCH_QUERY, { name: pattern, limit: 8 });
      for (const row of asRows(data.series)) {
        const id = asNum(row.id);
        const seriesName = asStr(row.name);
        if (id === null || !seriesName || found.has(id)) continue;
        const firstBook = asRow(asRows(row.book_series)[0]?.book);
        const author = asStr(asRow(asRows(firstBook?.contributions)[0]?.author)?.name);
        found.set(id, { id, name: seriesName, count: asNum(row.primary_books_count), author });
      }
      if (found.size >= 3) break;
    }
    return [...found.values()].slice(0, 10);
  }

  async seriesInfo(token: string, ids: number[]): Promise<Map<number, HcSeries>> {
    const out = new Map<number, HcSeries>();
    for (const batch of chunks(ids, SERIES_BATCH)) {
      const data = await this.query(token, SERIES_INFO_QUERY, { ids: batch });
      for (const row of asRows(data.series)) {
        const id = asNum(row.id);
        const seriesName = asStr(row.name);
        if (id !== null && seriesName) out.set(id, { id, name: seriesName, count: asNum(row.primary_books_count) });
      }
    }
    return out;
  }
}
