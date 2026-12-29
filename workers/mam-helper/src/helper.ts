import { stat } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";

import type {
  MamDownloadAnswer,
  MamRequest,
  MamSearchAnswer,
  MamTorrentFile,
} from "../../../packages/types/src/mam-download.ts";
import { FinalError, messageOf } from "./errors.ts";
import { log } from "./log.ts";
import type { Mam } from "./mam.ts";
import type { Qbittorrent, TorrentStatus } from "./qbittorrent.ts";
import type { Store } from "./store.ts";
import { bestBookFiles, parseTorrent } from "./torrent.ts";

const STEP_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;
/** Failures in a row before giving up, which takes about 20 minutes. */
const MAX_FAILURES = 10;
/** Requests are also looked for without a ring, in case one was missed. */
const REFRESH_MS = 10 * 60_000;
/** Nobody is waiting for the answer to an older search. */
const SEARCH_TTL_MS = 5 * 60_000;
const LEFTOVER_TTL_MS = 24 * 60 * 60_000;

type DownloadRequest = Extract<MamRequest, { kind: "download" }>;

interface Job {
  request: DownloadRequest;
  torrent: { hash: string; files: MamTorrentFile[]; books: MamTorrentFile[] } | null;
  answer: MamDownloadAnswer;
  /** What the server can read now. */
  written: string;
  /** A wedge is still to be spent. */
  wedge: boolean;
  failures: number;
  dueAt: number;
  busy: boolean;
}

export interface HelperOptions {
  store: Store;
  mam: Pick<Mam, "search" | "torrentFile" | "account" | "useWedge">;
  qbittorrent: Pick<Qbittorrent, "add" | "status" | "fileName">;
  /** Called once a file is in the bucket, or the download failed for good. */
  onSettled?: () => void;
  now?: () => number;
  /** Pause between looks at a download. */
  stepMs?: number;
}

const settled = (answer: MamDownloadAnswer) => answer.state === "copied" || answer.state === "error";
const idOf = (name: string) => name.slice(name.indexOf("/") + 1).replace(/\.json$/, "");

/**
 * Carries out the requests that BookOrbit leaves in the bucket. A request stays there until its
 * download has ended, so a restart picks up where it was: qBittorrent already has the torrent.
 */
export class Helper {
  private readonly options: HelperOptions;
  private readonly now: () => number;
  private readonly stepMs: number;
  private readonly jobs = new Map<string, Job>();
  private readonly searches = new Set<string>();
  private ring: string | null = null;
  private refreshedAt = -Infinity;

  constructor(options: HelperOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.stepMs = options.stepMs ?? STEP_MS;
  }

  /** One round. BookOrbit writes a new value to "ring" with each request, so an idle round is one small read. */
  async tick(): Promise<void> {
    const ring = await this.options.store.read("ring");
    if (ring !== this.ring || this.now() - this.refreshedAt >= REFRESH_MS) {
      await this.refresh();
      this.ring = ring;
      this.refreshedAt = this.now();
    }
    for (const job of this.jobs.values())
      if (!job.busy && !this.isOver(job) && job.dueAt <= this.now()) void this.work(job);
  }

  /** An outcome counts once the server can read it. */
  private isOver(job: Job): boolean {
    return settled(job.answer) && job.written === JSON.stringify(job.answer);
  }

  private async refresh(): Promise<void> {
    const { store } = this.options;
    const entries = await store.list("requests/");
    const wanted = new Set(entries.map((entry) => idOf(entry.name)));
    for (const id of this.jobs.keys()) if (!wanted.has(id)) this.jobs.delete(id);
    for (const { name, modifiedAt } of entries) {
      const text = await store.read(name);
      if (text === null) continue;
      let request: MamRequest;
      try {
        request = JSON.parse(text) as MamRequest;
      } catch {
        await store.remove(name);
        continue;
      }
      if (request.kind === "download") await this.follow(request);
      else if (this.now() - modifiedAt > SEARCH_TTL_MS) await store.remove(name);
      else if (!this.searches.has(request.id)) void this.search(request.id, request.query);
    }
    for (const folder of ["answers/", "files/"]) {
      for (const { name, modifiedAt } of await store.list(folder)) {
        if (!wanted.has(idOf(name)) && this.now() - modifiedAt > LEFTOVER_TTL_MS) await store.remove(name);
      }
    }
  }

  private async follow(request: DownloadRequest): Promise<void> {
    const known = this.jobs.get(request.id);
    if (known) {
      if (known.request.file !== request.file) known.dueAt = 0;
      known.request = request;
      return;
    }
    const text = await this.options.store.read(`answers/${request.id}.json`);
    const answer: MamDownloadAnswer = text
      ? (JSON.parse(text) as MamDownloadAnswer)
      : { state: "downloading", percent: 0, seeders: 0, files: [], fileName: null, error: null };
    this.jobs.set(request.id, {
      request,
      torrent: null,
      answer,
      written: text ?? "",
      wedge: request.wedge,
      failures: 0,
      dueAt: 0,
      busy: false,
    });
  }

  private async search(id: string, query: string): Promise<void> {
    const { store, mam } = this.options;
    const startedAt = this.now();
    this.searches.add(id);
    log("mam.search", "start", { id }, "searching MyAnonamouse");
    try {
      let answer: MamSearchAnswer;
      try {
        const torrents = await mam.search(query);
        // Good to know, but not worth failing a search for.
        answer = { error: null, torrents, account: await mam.account().catch(() => null) };
        log(
          "mam.search",
          "end",
          { id, durationMs: this.now() - startedAt, resultCount: answer.torrents.length },
          "search answered",
        );
      } catch (error) {
        answer = { error: messageOf(error), torrents: [], account: null };
        log(
          "mam.search",
          "fail",
          { id, durationMs: this.now() - startedAt, error: messageOf(error) },
          "search failed",
        );
      }
      await store.write(`answers/${id}.json`, JSON.stringify(answer));
      await store.remove(`requests/${id}.json`);
    } catch (error) {
      log("mam.search", "fail", { id, error: messageOf(error) }, "the answer could not be written");
    } finally {
      this.searches.delete(id);
    }
  }

  private async work(job: Job): Promise<void> {
    job.busy = true;
    const { id } = job.request;
    try {
      if (!settled(job.answer)) await this.step(job);
      job.failures = 0;
      job.dueAt = this.now() + this.stepMs;
    } catch (error) {
      job.failures += 1;
      job.dueAt = this.now() + Math.min(this.stepMs * 2 ** (job.failures - 1), MAX_RETRY_MS);
      const final = error instanceof FinalError || job.failures >= MAX_FAILURES;
      job.answer = { ...job.answer, state: final ? "error" : job.answer.state, error: messageOf(error) };
      log(
        "mam.download",
        "fail",
        { id, torrentId: job.request.torrentId, attempt: job.failures, error: messageOf(error) },
        final ? "gave up" : "will try again",
      );
    }
    try {
      await this.report(job);
    } catch (error) {
      log("mam.download", "fail", { id, error: messageOf(error) }, "the progress could not be written");
    }
    job.busy = false;
  }

  private async report(job: Job): Promise<void> {
    const text = JSON.stringify(job.answer);
    if (text === job.written || this.jobs.get(job.request.id) !== job) return;
    await this.options.store.write(`answers/${job.request.id}.json`, text);
    job.written = text;
    if (settled(job.answer)) this.options.onSettled?.();
  }

  private async step(job: Job): Promise<void> {
    const { qbittorrent } = this.options;
    const torrent = (job.torrent ??= await this.start(job));
    const status = await qbittorrent.status(torrent.hash);
    if (!status) throw new FinalError("The torrent is no longer in qBittorrent");
    if (status.broken) throw new FinalError(`qBittorrent stopped the torrent (${status.broken})`);

    const file =
      torrent.books.length === 1
        ? torrent.books[0]
        : torrent.books.find((book) => book.path === job.request.file);
    job.answer = {
      state: file ? "downloading" : "choose",
      percent: status.percent,
      seeders: status.seeders,
      files: file ? [] : torrent.books,
      fileName: null,
      error: null,
    };
    if (file && status.finished) await this.copy(job, torrent.hash, torrent.files.indexOf(file), status);
  }

  private async start(job: Job): Promise<NonNullable<Job["torrent"]>> {
    const { id, torrentId } = job.request;
    const { mam, qbittorrent } = this.options;
    const data = await mam.torrentFile(torrentId);
    const { hash, files } = parseTorrent(data);
    const books = bestBookFiles(files);
    // Checked before qBittorrent gets it, because a torrent that was started has to be seeded.
    if (books.length === 0)
      throw new FinalError("This torrent has no ebook file in it. It was not downloaded.");
    // It is there after a restart, or from an earlier download; then a wedge has been spent or gains nothing.
    if (!(await qbittorrent.status(hash))) {
      if (job.wedge) await mam.useWedge(torrentId);
      job.wedge = false;
      await qbittorrent.add(data, hash);
    }
    log("mam.download", "start", { id, torrentId, hash }, "torrent handed to qBittorrent");
    return { hash, files, books };
  }

  private async copy(job: Job, hash: string, index: number, status: TorrentStatus): Promise<void> {
    const { store, qbittorrent } = this.options;
    const { id, torrentId } = job.request;
    const name = await qbittorrent.fileName(hash, index);
    const folder = resolve(status.savePath);
    const path = resolve(folder, name ?? "");
    if (!name || !path.startsWith(folder === sep ? sep : folder + sep))
      throw new FinalError("qBittorrent does not say where the file is");
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) {
      throw new FinalError(
        `The helper cannot see ${path}. Give it the downloads folder at the same path as in the qBittorrent container.`,
      );
    }
    job.answer = { ...job.answer, state: "copying", percent: 100 };
    await this.report(job);
    const startedAt = this.now();
    await store.upload(`files/${id}`, path);
    job.answer = { ...job.answer, state: "copied", fileName: basename(path) };
    log(
      "mam.download",
      "end",
      { id, torrentId, durationMs: this.now() - startedAt, sizeBytes: info.size },
      "file copied to the bucket",
    );
  }
}
