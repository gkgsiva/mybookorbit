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
}

export interface UpdateHardcoverLibraryPayload {
  apiToken?: string;
  bucketPrefix?: string;
  include?: Partial<HardcoverLibraryInclude>;
}

export type HardcoverLibraryJobKind = "sync" | "match";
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
  /** The Hardcover sync. */
  syncJob: HardcoverLibraryJobStatus;
  /** Matches waiting or running: each one links a bucket file to a book. */
  matchJob: HardcoverLibraryJobStatus;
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

export interface HardcoverMatchRequest {
  bookId: number;
  objectKey: string;
}

export interface HardcoverAutoMatchPayload {
  /** Only matches whose best file scores at least this (default 90). */
  minScore?: number;
}
