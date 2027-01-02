/** Where book files can be picked from: the storage bucket, or the owner's own server. */
export const BOOK_FILE_STORES = ["bucket", "server"] as const;
export type BookFileStoreName = (typeof BOOK_FILE_STORES)[number];

/** A book file in the storage bucket outside BookOrbit's own folder, or on the owner's server. */
export interface BucketFile {
  key: string;
  name: string;
  folder: string;
  sizeBytes: number;
}

export interface BucketFileSuggestion extends BucketFile {
  /** 0 to 100: how well the file name fits the book's title and author. */
  score: number;
}

export interface BucketFolderPage {
  folders: string[];
  files: BucketFile[];
  /** The folder holds more book files than are listed. */
  truncated: boolean;
}

/** The ways this server can get a file for a book. */
export interface BookSources {
  bucketEnabled: boolean;
  /** Files on the owner's own server, when BOOK_SERVER_URL and its key are set. */
  serverEnabled: boolean;
  ircEnabled: boolean;
  /** MyAnonamouse downloads through the helper beside qBittorrent. */
  mamEnabled: boolean;
  /** The scurry address, or null when SCURRY_URL is not set. */
  scurryUrl: string | null;
}

export interface BookWithoutFile {
  bookId: number;
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesIndex: string | null;
  suggestions: BucketFileSuggestion[];
}

export interface BooksWithoutFilePage {
  items: BookWithoutFile[];
  page: number;
  size: number;
  total: number;
}

export type BucketCopyState = "idle" | "waiting" | "done" | "error";

/** Copying a bucket file to one book. */
export interface BucketCopyStatus {
  state: BucketCopyState;
  error: string | null;
}

/** A file the nightly check added to a book, or could not add. */
export interface AutoMatchedFile {
  bookId: number;
  title: string;
  fileName: string;
  folder: string;
  at: string;
  error: string | null;
}

/** Whether the books of a library without a file are matched with the bucket every night. */
export interface AutoMatchState {
  enabled: boolean;
  checkedAt: string | null;
  /** Why the last check failed. */
  error: string | null;
  recent: AutoMatchedFile[];
}

/** The copies queued for one library, polled while they run. */
export interface BucketMatchStatus {
  running: boolean;
  total: number;
  processed: number;
  failed: number;
}

/** Matching a whole library: first the files are checked, then the right ones are copied. */
export interface BucketMatchRun extends BucketMatchStatus {
  /** The numbers count files being checked, not copies. */
  checking: boolean;
  /** Why the check failed. */
  error: string | null;
}

export interface BucketCopyPayload {
  key: string;
}

/** Whether a book suggested from the bucket is already in the library. */
export type BucketBookState = "new" | "withoutFile" | "withFile" | "similar";

export type BucketBookFilter = "all" | "clear" | "check" | "hidden";

export interface BucketBookMatch {
  bookId: number;
  title: string;
  authors: string[];
  hasFiles: boolean;
}

/** A book that files in the bucket seem to be. */
export interface BucketBook {
  workId: string;
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesIndex: string | null;
  /** The details inside the file agree with its name, or a person corrected them. */
  clear: boolean;
  /** The details inside the file are still to be read. */
  pending: boolean;
  hidden: boolean;
  error: string | null;
  /** Best file first. */
  files: BucketFile[];
  state: BucketBookState;
  /** Books in the library it may be. */
  matches: BucketBookMatch[];
}

export interface BucketBookCounts {
  clear: number;
  check: number;
  hidden: number;
}

export interface BucketBookPage {
  items: BucketBook[];
  page: number;
  size: number;
  total: number;
  counts: BucketBookCounts;
}

/** Reading the bucket for books. */
export interface BucketScanStatus {
  running: boolean;
  /** Files whose details have to be read; 0 while the bucket is still being listed. */
  total: number;
  processed: number;
  failed: number;
  /** Null until this server has read the bucket since it started. */
  finishedAt: string | null;
  error: string | null;
  /** The bucket holds more files than are read. */
  truncated: boolean;
}

/** Making books from bucket files in one library. */
export interface BucketCreateStatus {
  running: boolean;
  total: number;
  processed: number;
  created: number;
  /** Books that were in the library without a file and got one. */
  attached: number;
  /** Books that already have a file in the library. */
  present: number;
  /** Books that may already be in the library, left for a person. */
  unsure: number;
  failed: number;
}

export interface BucketBooksStatus {
  scan: BucketScanStatus;
  create: BucketCreateStatus;
}

export interface BucketCreateOptions {
  /** Add one file of every format instead of only the best one. */
  allFormats: boolean;
  /** Look up what the file does not say (description, cover) with the metadata providers. */
  findDetails: boolean;
}

export interface BucketBookChoice {
  workId: string;
  /** Add the file to this book of the library. */
  bookId?: number;
  /** Make a new book even though a similar one is there. */
  separate?: boolean;
}

export interface CreateBucketBooksPayload extends BucketCreateOptions {
  items: BucketBookChoice[];
}

export interface EditBucketBookPayload {
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesIndex: string | null;
}
