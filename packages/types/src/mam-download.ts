/**
 * MyAnonamouse downloads. The server and the helper (workers/mam-helper) never connect to each other:
 * each leaves small JSON files for the other in the bucket. The helper imports this file for its types
 * only, so it must not import anything or export values.
 */

/** A torrent as the helper found it. */
export interface MamTorrent {
  id: number;
  title: string;
  authors: string[];
  series: string | null;
  category: string;
  formats: string[];
  sizeBytes: number;
  language: string;
  seeders: number;
  /** Does not count against the download ratio. */
  freeleech: boolean;
  /** Only VIP members can download it. */
  vip: boolean;
  /** Downloaded with this account before. */
  snatched: boolean;
}

/** How the MyAnonamouse account stands. */
export interface MamAccount {
  username: string;
  ratio: string;
  bonusPoints: number;
  /** Freeleech wedges left to spend. */
  wedges: number;
  /** Torrents that have not been seeded long enough yet, and how many are allowed. */
  unsatisfied: number | null;
  unsatisfiedLimit: number | null;
}

export interface MamTorrentFile {
  path: string;
  sizeBytes: number;
}

/** requests/<id>.json, written by the server. Removing a download request makes the helper stop following it. */
export type MamRequest =
  | { kind: "search"; id: string; query: string }
  | {
      kind: "download";
      id: string;
      torrentId: number;
      /** The file to copy, when the torrent leaves a choice. */
      file: string | null;
      /** Spend a freeleech wedge on it first. */
      wedge: boolean;
    };

/** answers/<id>.json for a search, written by the helper. */
export interface MamSearchAnswer {
  error: string | null;
  torrents: MamTorrent[];
  account: MamAccount | null;
}

export type MamHelperState = "downloading" | "choose" | "copying" | "copied" | "error";

/** answers/<id>.json for a download, written by the helper. Once "copied", the file is at files/<id>. */
export interface MamDownloadAnswer {
  state: MamHelperState;
  percent: number;
  seeders: number;
  /** The book files to choose from. */
  files: MamTorrentFile[];
  /** Name of the file that was copied. */
  fileName: string | null;
  /** Why it failed or, in another state, what is being tried again. */
  error: string | null;
}

export type MamDownloadState = "waiting" | "adding" | MamHelperState;

/** A torrent being fetched for one book, as the client shows it. */
export interface MamDownload {
  title: string;
  state: MamDownloadState;
  percent: number;
  seeders: number;
  files: MamTorrentFile[];
  error: string | null;
  /** The helper has not picked the request up for a while, so it is probably not running. */
  helperQuiet: boolean;
}

export interface MamDownloadStatus {
  download: MamDownload | null;
}

/** Best match first. */
export interface MamSearch {
  id: string;
  state: "waiting" | "done" | "error";
  results: MamTorrent[];
  account: MamAccount | null;
  error: string | null;
  helperQuiet: boolean;
}

export interface MamSearchPayload {
  query?: string;
}

export interface MamDownloadPayload {
  searchId: string;
  torrentId: number;
  useWedge?: boolean;
}

export interface MamFilePayload {
  path: string;
}

/** The administrator's switch. It is not available without S3 storage. */
export interface MamSwitchState {
  available: boolean
  enabled: boolean
}
