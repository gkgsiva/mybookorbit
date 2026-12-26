/** One IRC search result, ranked for the book it was searched for. */
export interface IrcResultView {
  /** Position in the results file: send it back to download this result. */
  index: number;
  bot: string;
  title: string;
  size: string | null;
  ext: string | null;
  bytes: number | null;
  score: number;
  /** 0 to 10: how well the name fits the book. */
  match: number;
  why: string[];
  warn: string[];
}

export type IrcJobState = "queued" | "running" | "done" | "error";

/** A search or download on IRC, polled by the page until it is done or failed. */
export interface IrcJobView {
  id: string;
  kind: "search" | "download";
  state: IrcJobState;
  status: string;
  error: string | null;
  /** Why it failed: timeout, flood, offline, refused, stalled, transfer, disconnected, bad_file or error. */
  reason: string | null;
  query: string | null;
  /** Search: results that look like the book, best first. Null until the search is done. */
  results: IrcResultView[] | null;
  best: number | null;
  /** The best result looks right without a person checking it. */
  bestSure: boolean;
  /** Download: the result being downloaded. */
  title: string | null;
  bot: string | null;
  fileName: string | null;
  received: number;
  size: number;
}

export interface IrcSearchPayload {
  /** Words to search for; the book's author and title when left out. */
  query?: string;
}

export interface IrcDownloadPayload {
  searchJobId: string;
  index: number;
}
