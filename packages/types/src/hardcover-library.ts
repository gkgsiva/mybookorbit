/** Fork feature: a library built from a Hardcover account, whose books are matched to bucket files later. */

export interface HardcoverLibraryInclude {
  /** Every list of the account. */
  lists: boolean;
  /** The Want to read shelf. */
  wantToRead: boolean;
  /** Series the account follows in the series tracker. */
  followedSeries: boolean;
  /** Series of the books the account is reading or has read. */
  readSeries: boolean;
  /** Every book on the Read, Currently reading, Paused and Did not finish shelves. */
  allShelves: boolean;
}

export const DEFAULT_HARDCOVER_LIBRARY_INCLUDE: HardcoverLibraryInclude = {
  lists: true,
  wantToRead: true,
  followedSeries: true,
  readSeries: true,
  allShelves: false,
};

export interface CreateHardcoverLibraryPayload {
  name: string;
  apiToken: string;
  /** Bucket folder ("" for the whole bucket, else ending in "/") whose files books are matched to. */
  bucketPrefix?: string;
  include?: Partial<HardcoverLibraryInclude>;
  /** Defaults to true. */
  autoSync?: boolean;
  /** Defaults to true. */
  autoMatch?: boolean;
}

export interface UpdateHardcoverLibraryPayload {
  /** Sync from Hardcover once a day on its own. */
  autoSync?: boolean;
  /** After each sync, and every few hours, match waiting books to new bucket files that clearly fit. */
  autoMatch?: boolean;
  apiToken?: string;
  bucketPrefix?: string;
  include?: Partial<HardcoverLibraryInclude>;
}

export type HardcoverLibraryJobKind = "sync" | "match" | "collection";
export type HardcoverLibraryJobState = "idle" | "running" | "done" | "error";

export interface HardcoverLibraryJobStatus {
  kind: HardcoverLibraryJobKind | null;
  state: HardcoverLibraryJobState;
  message: string | null;
  total: number;
  processed: number;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface HardcoverLibrarySummary {
  libraryId: number;
  libraryName: string;
  hardcoverUsername: string | null;
  bucketPrefix: string;
  include: HardcoverLibraryInclude;
  bookCount: number;
  matchedCount: number;
  listCount: number;
  seriesCount: number;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  cloudStorageEnabled: boolean;
  /** Books without a file can be searched for and downloaded from IRC. */
  ircEnabled: boolean;
  /** The scurry address (SCURRY_URL) that books without a file link to, or null when unset. */
  scurryUrl: string | null;
  autoSync: boolean;
  autoMatch: boolean;
  /** When the bucket was last checked for new files on its own, and how many books that queued. */
  lastAutoMatchAt: string | null;
  lastAutoMatchCount: number | null;
  /** The Hardcover sync. */
  syncJob: HardcoverLibraryJobStatus;
  /** Matches waiting or running: each one links a bucket file to a book. */
  matchJob: HardcoverLibraryJobStatus;
  /** A collection being filled from a bucket folder. */
  collectionJob: HardcoverLibraryJobStatus;
}

export interface HardcoverBucketFile {
  key: string;
  name: string;
  folder: string;
  sizeBytes: number;
}

export interface HardcoverBucketSuggestion extends HardcoverBucketFile {
  /** 0 to 100: how well the file name fits the book's title and author. */
  score: number;
  /** The Library app has this file filed under the book. */
  fromLibraryApp?: boolean;
}

export interface HardcoverUnmatchedBook {
  bookId: number;
  hardcoverBookId: number;
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesPosition: string | null;
  /** The best bucket files for this book, best first. Empty when nothing fits. */
  suggestions: HardcoverBucketSuggestion[];
  /** Why the last match of this book failed, if it did. */
  matchError: string | null;
}

export interface HardcoverUnmatchedPage {
  items: HardcoverUnmatchedBook[];
  total: number;
  page: number;
  size: number;
}

export interface HardcoverMatchedBook {
  bookId: number;
  hardcoverBookId: number;
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesPosition: string | null;
  /** The bucket file the book is linked to, when it was matched from the bucket. */
  objectKey: string | null;
  matchedAt: string | null;
}

export interface HardcoverMatchedPage {
  items: HardcoverMatchedBook[];
  total: number;
  page: number;
  size: number;
}

export interface HardcoverMatchRequest {
  bookId: number;
  objectKey: string;
  /** For a book that already has a file: link this one instead. */
  replace?: boolean;
}

export interface HardcoverUnmatchRequest {
  bookId: number;
}

export interface HardcoverFolderFile extends HardcoverBucketFile {
  /** Already linked to a book in BookOrbit. */
  linked: boolean;
}

export interface HardcoverFolderFilesPage {
  files: HardcoverFolderFile[];
  /** More files were in the folder than could be listed. */
  truncated: boolean;
}

export interface HardcoverFolderCollectionPayload {
  /** Name of a new collection. Give this or collectionId. */
  name?: string;
  /** An existing collection of yours to add the books to. */
  collectionId?: number;
  /** Bucket files to add, all under one folder. */
  objectKeys: string[];
}

export interface HardcoverAutoMatchPayload {
  /** Only matches whose best file scores at least this (default 90). */
  minScore?: number;
}

export interface HardcoverSeriesBook {
  hardcoverBookId: number;
  /** The BookOrbit book, when the book is in this library. */
  bookId: number | null;
  title: string;
  position: number;
  hasFile: boolean;
  /** Your reading status on Hardcover: 1 want to read, 2 reading, 3 read, 4 paused, 5 did not finish. */
  hardcoverStatus: number | null;
}

export interface HardcoverSeriesProgress {
  shelfId: number;
  name: string;
  collectionId: number | null;
  books: HardcoverSeriesBook[];
  /** Books of the series with a file. */
  owned: number;
  /** Books of the series you marked read on Hardcover. */
  read: number;
}

export interface HardcoverSeriesPage {
  items: HardcoverSeriesProgress[];
  total: number;
  page: number;
  size: number;
}

export interface HardcoverNextBook {
  bookId: number;
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesPosition: string | null;
  hasFile: boolean;
  /** Why it is next: you are reading it, it follows the last book you read in a series, or it is on Want to read. */
  reason: "reading" | "series" | "want_to_read";
}

export interface HardcoverStatusSyncState {
  /** You may sync reading status to Hardcover at all (a permission an admin grants). */
  permitted: boolean;
  /** A Hardcover key is saved in Settings, Hardcover. */
  connected: boolean;
  /** Sending reading status to Hardcover is on, and this library is not left out. */
  libraryIncluded: boolean;
  /** Only books picked one by one sync (Settings, Hardcover). */
  selectedOnly: boolean;
}

export interface HardcoverStatusSyncPayload {
  enabled: boolean;
}

/** What to do about a series' missing volumes. "auto" fills a series found through a book and only shows the rest. */
export type HardcoverSeriesMode = "auto" | "fill" | "show" | "ignore";

export const HARDCOVER_SERIES_MODES: readonly HardcoverSeriesMode[] = ["auto", "fill", "show", "ignore"];

/** A BookOrbit series of a Hardcover library, and the Hardcover series it is. */
export interface HardcoverSeriesLink {
  seriesId: number;
  name: string;
  /** Books of the series in this library, and how many of them have a file. */
  bookCount: number;
  withFile: number;
  hardcoverSeriesId: number | null;
  hardcoverSeriesName: string | null;
  hardcoverCount: number | null;
  /** "book": found from a member book's Hardcover data. "manual": picked by hand. */
  matchedBy: "book" | "manual" | null;
  mode: HardcoverSeriesMode;
  /** The mode in effect: whether missing volumes are being added. */
  filling: boolean;
}

export type HardcoverSeriesLinkFilter = "all" | "gaps" | "filling" | "unlinked" | "ignored";

export interface HardcoverSeriesLinkPage {
  items: HardcoverSeriesLink[];
  total: number;
  page: number;
  size: number;
}

/** A Hardcover series that may be the one a BookOrbit series is. */
export interface HardcoverSeriesCandidate {
  id: number;
  name: string;
  count: number | null;
  author: string | null;
}

export interface UpdateHardcoverSeriesLinkPayload {
  mode?: HardcoverSeriesMode;
  /** Pick the Hardcover series by hand; null forgets a hand-picked link. */
  hardcoverSeriesId?: number | null;
}
