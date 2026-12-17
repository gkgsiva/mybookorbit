import { HC_STATUS } from './hardcover-library.api';
import { pickNext } from './hardcover-library-progress.service';
import type { SeriesBookRow } from './hardcover-library.repository';
import { dueWork, AUTO_MATCH_EVERY_MS, AUTO_SYNC_EVERY_MS } from './hardcover-library-scheduler.service';

let nextId = 1;
const row = (shelfId: number, position: number, hcStatus: number | null, hasFile = false, title = `Book ${position}`): SeriesBookRow => ({
  shelfId,
  position,
  hardcoverBookId: 1000 + nextId,
  bookId: nextId++,
  title,
  authors: ['A'],
  seriesName: `Series ${shelfId}`,
  seriesPosition: String(position),
  hcStatus,
  status: hasFile ? 'present' : 'missing',
});

describe('pickNext', () => {
  it('puts books being read first, then the next unread book of each series you started, then Want to read', () => {
    const reading = row(0, 0, HC_STATUS.READING, false, 'Reading now');
    const series = [
      row(1, 1, HC_STATUS.READ),
      row(1, 2, HC_STATUS.DNF),
      row(1, 3, null, true, 'Mistborn 3'),
      row(1, 4, null),
      row(2, 1, null, true, 'Never started'),
      row(3, 1, HC_STATUS.READ),
      row(3, 2, null, false, 'Stormlight 2'),
      row(3, 3, HC_STATUS.READ),
    ];
    const want = row(0, 0, HC_STATUS.WANT_TO_READ, true, 'Wanted');
    const next = pickNext(series, [reading, want]);
    expect(next.map((b) => [b.title, b.reason])).toEqual([
      ['Reading now', 'reading'],
      ['Mistborn 3', 'series'],
      ['Wanted', 'want_to_read'],
    ]);
  });

  it('skips a series whose next book is already being read, and lists books with a file first', () => {
    const series = [row(1, 1, HC_STATUS.READ), row(1, 2, HC_STATUS.READING), row(2, 1, HC_STATUS.READ), row(2, 2, null, false, 'No file')];
    const next = pickNext(series, [row(0, 0, HC_STATUS.WANT_TO_READ, false, 'W1'), row(0, 0, HC_STATUS.WANT_TO_READ, true, 'W2')]);
    expect(next.map((b) => b.title)).toEqual(['No file', 'W2', 'W1']);
  });
});

describe('dueWork', () => {
  const now = Date.UTC(2026, 11, 17, 12);
  const library = {
    libraryId: 1,
    userId: 1,
    autoSync: true,
    autoMatch: true,
    lastSyncedAt: new Date(now - 60_000),
    lastAutoMatchAt: new Date(now - 60_000),
  };

  it('syncs once a day and checks the bucket every few hours', () => {
    expect(dueWork(library, now)).toBeNull();
    expect(dueWork({ ...library, lastSyncedAt: new Date(now - AUTO_SYNC_EVERY_MS) }, now)).toBe('sync');
    expect(dueWork({ ...library, lastSyncedAt: null }, now)).toBe('sync');
    expect(dueWork({ ...library, lastAutoMatchAt: new Date(now - AUTO_MATCH_EVERY_MS) }, now)).toBe('match');
  });

  it('does nothing that is turned off', () => {
    expect(dueWork({ ...library, autoSync: false, lastSyncedAt: null }, now)).toBeNull();
    expect(dueWork({ ...library, autoMatch: false, lastAutoMatchAt: null }, now)).toBeNull();
  });
});
