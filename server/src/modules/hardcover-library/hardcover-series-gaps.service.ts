import { Injectable, Logger, NotFoundException } from '@nestjs/common';

import type {
  HardcoverSeriesCandidate,
  HardcoverSeriesLinkFilter,
  HardcoverSeriesLinkPage,
  UpdateHardcoverSeriesLinkPayload,
} from '@bookorbit/types';

import type { HardcoverSeriesLinkRow } from '../../db/cloud-schema';
import { HardcoverLibraryApi, type HcBook } from './hardcover-library.api';
import type { JobHandle } from './hardcover-library-jobs';
import type { HardcoverSnapshot } from './hardcover-library-sync.service';
import { HardcoverSeriesLinksRepository, isFilling, type SeriesLinkUpdate, type SeriesMemberRow } from './hardcover-series-links.repository';

/** A series filled by hand stops here, so a mistaken link cannot flood the library. */
const MANUAL_FILL_MAX_BOOKS = 300;
/** Shelf positions for filled series come after the account's own shelves. */
const FILLED_SHELF_POSITION = 10_000;

export function seriesKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/\s+(series|saga|trilogy|chronicles)$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * The Hardcover series a BookOrbit series is, read from its member books' Hardcover data: a
 * series of the same name that the most members belong to.
 */
export function linkFromBooks(seriesName: string, members: SeriesMemberRow[], books: Map<number, HcBook>): SeriesLinkUpdate | null {
  const key = seriesKey(seriesName);
  const votes = new Map<number, { count: number; name: string; total: number | null }>();
  for (const member of members) {
    const book = member.hardcoverBookId === null ? undefined : books.get(member.hardcoverBookId);
    for (const ref of book?.series ?? []) {
      if (seriesKey(ref.name) !== key) continue;
      const vote = votes.get(ref.id) ?? { count: 0, name: ref.name, total: ref.count };
      vote.count += 1;
      votes.set(ref.id, vote);
    }
  }
  const best = [...votes.entries()].sort((a, b) => b[1].count - a[1].count)[0];
  if (!best) return null;
  return { hardcoverSeriesId: best[0], hardcoverSeriesName: best[1].name, hardcoverCount: best[1].total, matchedBy: 'book' };
}

const sameLink = (row: HardcoverSeriesLinkRow, next: SeriesLinkUpdate | null) =>
  row.hardcoverSeriesId === (next?.hardcoverSeriesId ?? null) &&
  row.hardcoverSeriesName === (next?.hardcoverSeriesName ?? null) &&
  row.hardcoverCount === (next?.hardcoverCount ?? null) &&
  row.matchedBy === (next?.matchedBy ?? null);

/**
 * Missing volumes of BookOrbit series: each series is linked to its Hardcover series, and a series
 * that is filling becomes one more series shelf of the sync, so its missing volumes are added as
 * books without a file and its collection follows the Hardcover series.
 */
@Injectable()
export class HardcoverSeriesGapsService {
  private readonly logger = new Logger(HardcoverSeriesGapsService.name);

  constructor(
    private readonly repo: HardcoverSeriesLinksRepository,
    private readonly api: HardcoverLibraryApi,
  ) {}

  /** Links the library's series, adds the series that are filling to the snapshot and drops the ignored ones. */
  async extendSnapshot(libraryId: number, token: string, snap: HardcoverSnapshot, job?: JobHandle): Promise<{ filled: number; ignored: number }> {
    job?.message('Checking your series for missing volumes');
    const members = await this.repo.members(libraryId);
    const bySeries = new Map<number, SeriesMemberRow[]>();
    for (const row of members) bySeries.set(row.seriesId, [...(bySeries.get(row.seriesId) ?? []), row]);
    const links = new Map((await this.repo.links(libraryId)).map((row) => [row.seriesId, row]));

    const effective: HardcoverSeriesLinkRow[] = [];
    for (const [seriesId, rows] of bySeries) {
      const current = links.get(seriesId);
      if (current?.matchedBy === 'manual') {
        effective.push(current);
        continue;
      }
      const found = linkFromBooks(rows[0]!.seriesName, rows, snap.books);
      if (!current || !sameLink(current, found)) {
        const update: SeriesLinkUpdate = found ?? { hardcoverSeriesId: null, hardcoverSeriesName: null, hardcoverCount: null, matchedBy: null };
        await this.repo.saveLink(libraryId, seriesId, update);
        effective.push({ ...(current ?? ({ mode: 'auto' } as HardcoverSeriesLinkRow)), ...update, seriesId, libraryId });
      } else effective.push(current);
    }

    const ignored = new Set(effective.filter((l) => l.mode === 'ignore' && l.hardcoverSeriesId !== null).map((l) => l.hardcoverSeriesId!));
    const present = new Set(snap.shelves.filter((s) => s.kind === 'series').map((s) => s.hardcoverId));
    const filling = effective.filter((l) => isFilling(l) && !ignored.has(l.hardcoverSeriesId!) && !present.has(l.hardcoverSeriesId!));
    const wanted = [...new Map(filling.map((l) => [l.hardcoverSeriesId!, l])).values()];
    const lists =
      wanted.length > 0
        ? await this.api.seriesBooks(
            token,
            wanted.map((l) => l.hardcoverSeriesId!),
          )
        : new Map<number, HcBook[]>();

    wanted.forEach((link, i) => {
      const list = (lists.get(link.hardcoverSeriesId!) ?? []).slice(0, MANUAL_FILL_MAX_BOOKS);
      const listIds = new Set(list.map((book) => book.id));
      const held = new Set(
        (bySeries.get(link.seriesId) ?? [])
          .filter((m) => m.seriesIndex !== null && (m.hardcoverBookId === null || !listIds.has(m.hardcoverBookId)))
          .map((m) => Number(m.seriesIndex)),
      );
      const positionOf = (book: HcBook, j: number) => book.series.find((ref) => ref.id === link.hardcoverSeriesId)?.position ?? j + 1;
      // A volume that a library book outside this Hardcover series already stands for is not added again.
      const kept = list.filter((book, j) => !held.has(positionOf(book, j)));
      if (kept.length === 0) return;
      for (const book of kept) snap.books.set(book.id, snap.books.get(book.id) ?? book);
      snap.shelves.push({
        kind: 'series',
        hardcoverId: link.hardcoverSeriesId!,
        name: link.hardcoverSeriesName ?? `Series ${link.hardcoverSeriesId}`,
        position: FILLED_SHELF_POSITION + i,
        bookIds: kept.map((book) => book.id),
        positions: kept.map((book) => positionOf(book, list.indexOf(book))),
      });
    });

    if (ignored.size > 0) {
      snap.shelves = snap.shelves.filter((s) => !(s.kind === 'series' && ignored.has(s.hardcoverId)));
      const keep = new Set(snap.shelves.flatMap((s) => s.bookIds));
      for (const id of [...snap.books.keys()]) if (!keep.has(id)) snap.books.delete(id);
    }
    this.logger.log(
      `[hardcover_library.series_gaps] [end] libraryId=${libraryId} seriesCount=${bySeries.size} filledCount=${wanted.length} ignoredCount=${ignored.size} - series gaps checked`,
    );
    return { filled: wanted.length, ignored: ignored.size };
  }

  async page(
    libraryId: number,
    page: number,
    size: number,
    q: string | undefined,
    filter: HardcoverSeriesLinkFilter,
  ): Promise<HardcoverSeriesLinkPage> {
    const { rows, total } = await this.repo.page(libraryId, page, size, q, filter);
    return {
      page,
      size,
      total,
      items: rows.map((row) => ({
        seriesId: row.seriesId,
        name: row.name,
        bookCount: row.bookCount,
        withFile: row.withFile,
        hardcoverSeriesId: row.hardcoverSeriesId,
        hardcoverSeriesName: row.hardcoverSeriesName,
        hardcoverCount: row.hardcoverCount,
        matchedBy: row.matchedBy === 'book' || row.matchedBy === 'manual' ? row.matchedBy : null,
        mode: row.mode === 'fill' || row.mode === 'show' || row.mode === 'ignore' ? row.mode : 'auto',
        filling: isFilling(row),
      })),
    };
  }

  async candidates(libraryId: number, seriesId: number, token: string): Promise<HardcoverSeriesCandidate[]> {
    const link = await this.requireLink(libraryId, seriesId);
    const name = (await this.repo.seriesName(link.seriesId)) ?? '';
    return name ? this.api.searchSeries(token, name) : [];
  }

  /** Changes a series' mode or its Hardcover series. Returns whether the library should sync to apply it. */
  async update(libraryId: number, seriesId: number, dto: UpdateHardcoverSeriesLinkPayload, token: string): Promise<boolean> {
    await this.requireLink(libraryId, seriesId);
    const update: Partial<SeriesLinkUpdate> & { mode?: UpdateHardcoverSeriesLinkPayload['mode'] } = {};
    if (dto.mode) update.mode = dto.mode;
    if (dto.hardcoverSeriesId === null)
      Object.assign(update, { hardcoverSeriesId: null, hardcoverSeriesName: null, hardcoverCount: null, matchedBy: null });
    else if (dto.hardcoverSeriesId !== undefined) {
      const info = (await this.api.seriesInfo(token, [dto.hardcoverSeriesId])).get(dto.hardcoverSeriesId);
      if (!info) throw new NotFoundException('Hardcover has no series with this id');
      Object.assign(update, { hardcoverSeriesId: info.id, hardcoverSeriesName: info.name, hardcoverCount: info.count, matchedBy: 'manual' });
    }
    await this.repo.saveLink(libraryId, seriesId, update);
    return true;
  }

  private async requireLink(libraryId: number, seriesId: number): Promise<HardcoverSeriesLinkRow> {
    const link = await this.repo.findLink(libraryId, seriesId);
    if (!link) throw new NotFoundException('This series is not in this Hardcover library');
    return link;
  }
}
