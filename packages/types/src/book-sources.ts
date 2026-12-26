/** A book file somewhere in the storage bucket, outside BookOrbit's own folder. */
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
  ircEnabled: boolean;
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

/** The copies queued for one library, polled while they run. */
export interface BucketMatchStatus {
  running: boolean;
  total: number;
  processed: number;
  failed: number;
}

export interface BucketCopyPayload {
  key: string;
}
