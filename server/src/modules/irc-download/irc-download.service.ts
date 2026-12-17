import { ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { createWriteStream } from 'fs';
import { mkdir, readFile, rm, stat } from 'fs/promises';
import { extname, join } from 'path';
import { pipeline } from 'stream/promises';
import * as unzipper from 'unzipper';

import type { IrcJobView, IrcResultView } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { ircDownloadConfig } from './irc-download.config';
import { IrcJobError, receiveDcc, type IrcFailReason } from './irc-dcc';
import { safeFilename } from './irc-proto';
import { rankResults, unsure, type RankInfo } from './irc-rank';
import { bookExt, parseResultsFile, sizeBytes, type IrcResult } from './irc-results';
import { IrcSession, IrcSessionError, type IrcEvent, type IrcListener } from './irc-session';

const BOOK_EXTS = new Set(['epub', 'mobi', 'azw', 'azw3', 'pdf', 'fb2', 'djvu', 'txt', 'rtf', 'doc', 'docx', 'lit', 'cbz', 'cbr', 'pdb', 'prc']);
const REFUSED_PATTERNS = [
  'file not found',
  'no such file',
  'does not exist',
  'invalid request',
  'not available',
  'is not in my list',
  "couldn't find",
  'could not find',
];
const NO_RESULTS_PATTERNS = ['returned no matches', 'no matches', 'no results', 'nothing found', 'found 0 ', '0 results'];
const SERVICE_NICKS = new Set(['chanserv', 'nickserv', 'memoserv', 'botserv', 'operserv', 'hostserv', 'global', 'alis']);
const SHORT_WAIT_S = 60;
const MAX_JOBS = 50;
const RANK_TTL_MS = 15_000;
/** How often a waiting search refreshes its status, so the page shows it is still alive. */
const STATUS_TICK_MS = 5000;
const DOWNLOAD_RETRIES = 1;
const RETRY_BACKOFF_MS = 5000;
const RETRY_REASONS: IrcFailReason[] = ['disconnected', 'stalled', 'transfer'];

/** Seconds a bot asks us to wait ("please wait 15 seconds"), or null. */
export function rateLimitWait(low: string): number | null {
  if (!/flood|too (fast|many|soon)|slow down|between (searches|requests)|try again (in|after)|rate.?limit|wait \d+ ?(sec|s\b|min)/.test(low))
    return null;
  const sec = /(\d+)\s*(?:sec|s\b)/.exec(low);
  if (sec) return Number(sec[1]) + 1;
  const min = /(\d+)\s*min/.exec(low);
  if (min) return Number(min[1]) * 60;
  const hour = /(\d+)\s*(?:hour|hr)/.exec(low);
  return hour ? Number(hour[1]) * 3600 : null;
}

/** Network services and server greetings, which say nothing about a search. */
export function isServiceNotice(nick: string, text: string): boolean {
  const n = nick.toLowerCase();
  const low = text.toLowerCase();
  return (
    !n ||
    SERVICE_NICKS.has(n) ||
    n.endsWith('serv') ||
    (n.includes('.') && !n.includes(' ')) ||
    low.startsWith('welcome to') ||
    (low.startsWith('[#') && low.includes('welcome'))
  );
}

/** Other wordings to search when the first found nothing: the title alone, and surname with title. */
export function searchVariants(query: string, book?: { title: string; authors: string[] }): string[] {
  if (!book) return [];
  const core = book.title
    .replace(/\s*\([^()]*\)/g, '')
    .replace(/\s*:.*$/, '')
    .replace(/[[\](){}:;,!?"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const surname =
    (book.authors[0] ?? '')
      .split(/\s+/)
      .filter((w) => w.length > 2)
      .pop() ?? '';
  const seen = new Set([query.toLowerCase()]);
  const out: string[] = [];
  for (const q of [surname ? `${surname} ${core}` : '', core]) {
    if (q.length >= 3 && !seen.has(q.toLowerCase())) {
      seen.add(q.toLowerCase());
      out.push(q);
    }
  }
  return out;
}

class EventQueue implements IrcListener {
  private items: IrcEvent[] = [];
  private waiter: (() => void) | null = null;

  constructor(
    readonly kind: 'search' | 'download',
    readonly bot?: string,
    readonly fileName?: string,
  ) {}

  push(event: IrcEvent): void {
    this.items.push(event);
    this.waiter?.();
  }

  async next(deadline: number): Promise<IrcEvent | null> {
    while (this.items.length === 0) {
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiter = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.waiter = null;
    }
    return this.items.shift() ?? null;
  }
}

export interface IrcBook {
  title: string;
  authors: string[];
  /** 0 to 10, or null when the result is not this book. */
  matchOf: (entry: IrcResult) => number | null;
}

/** Called once the book is on disk; the file is deleted after it returns. */
export type IrcDeliver = (filePath: string, fileName: string) => Promise<void>;

interface IrcJob {
  id: string;
  kind: 'search' | 'download';
  userId: number;
  /** What the job is for, set by the feature that started it (for example a book id). */
  tag: string;
  state: 'queued' | 'running' | 'done' | 'error';
  status: string;
  error: string | null;
  reason: IrcFailReason | null;
  query: string | null;
  book: IrcBook | null;
  results: IrcResult[] | null;
  entry: IrcResult | null;
  deliver: IrcDeliver | null;
  fileName: string | null;
  received: number;
  size: number;
  createdAt: number;
  finishedAt: number | null;
  rankCache: { at: number; ranking: [number, RankInfo][] } | null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Searches IRC book channels and downloads what you pick, one job at a time over one shared
 * connection that closes when idle. Requests never wait on IRC: they queue a job and poll it. Jobs
 * are kept in memory (the most recent 50); a restart forgets them. Ported from the Library app's
 * BookClient, for one network and without its bot health history.
 */
@Injectable()
export class IrcDownloadService implements OnModuleDestroy {
  private readonly logger = new Logger(IrcDownloadService.name);
  private readonly jobs = new Map<string, IrcJob>();
  private readonly session: IrcSession;
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private lastSearchAt = 0;
  private pausedUntil = 0;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(@Inject(ircDownloadConfig.KEY) private readonly cfg: ConfigType<typeof ircDownloadConfig>) {
    this.session = new IrcSession(cfg);
  }

  onModuleDestroy(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.session.close('shutting down');
  }

  enabled(): boolean {
    return this.cfg.enabled;
  }

  search(query: string, userId: number, tag: string, book?: IrcBook): IrcJobView {
    const q = query.split(/\s+/).filter(Boolean).join(' ').slice(0, 200);
    const job = this.newJob('search', userId, tag);
    Object.assign(job, { query: q, book: book ?? null });
    return this.submit(job);
  }

  download(searchJobId: string, index: number, userId: number, tag: string, deliver: IrcDeliver): IrcJobView {
    const search = this.owned(searchJobId, userId);
    if (search.kind !== 'search' || !search.results) throw new NotFoundException('Search not found');
    const entry = search.results[index];
    if (!entry || !entry.request.startsWith('!')) throw new NotFoundException('Result not found');
    const job = this.newJob('download', userId, tag);
    Object.assign(job, { entry, book: search.book, deliver });
    return this.submit(job);
  }

  get(jobId: string, userId: number): IrcJobView {
    return this.view(this.owned(jobId, userId));
  }

  /** The search job, for the feature that started it, to check its tag. */
  tagOf(jobId: string, userId: number): string {
    return this.owned(jobId, userId).tag;
  }

  private owned(jobId: string, userId: number): IrcJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new NotFoundException('This IRC job is gone (finished long ago, or the server restarted)');
    if (job.userId !== userId) throw new ForbiddenException('Not your IRC job');
    return job;
  }

  private newJob(kind: IrcJob['kind'], userId: number, tag: string): IrcJob {
    if (!this.cfg.enabled) throw new ServiceUnavailableException('IRC download is turned off on this server');
    return {
      id: randomUUID(),
      kind,
      userId,
      tag,
      state: 'queued',
      status: 'Waiting in queue',
      error: null,
      reason: null,
      query: null,
      book: null,
      results: null,
      entry: null,
      deliver: null,
      fileName: null,
      received: 0,
      size: 0,
      createdAt: Date.now(),
      finishedAt: null,
      rankCache: null,
    };
  }

  private submit(job: IrcJob): IrcJobView {
    this.jobs.set(job.id, job);
    this.prune();
    this.pending += 1;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.queue = this.queue.then(() => this.run(job)).finally(() => this.afterJob());
    return this.view(job);
  }

  private afterJob(): void {
    this.pending -= 1;
    if (this.pending > 0) return;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.pending === 0 && this.session.alive) this.session.close('idle');
    }, this.cfg.idleTimeoutMs);
    this.idleTimer.unref();
  }

  private prune(): void {
    const finished = [...this.jobs.values()].filter((j) => j.finishedAt !== null).sort((a, b) => a.finishedAt! - b.finishedAt!);
    let extra = this.jobs.size - MAX_JOBS;
    for (const job of finished) {
      if (extra-- <= 0) break;
      this.jobs.delete(job.id);
    }
  }

  private async run(job: IrcJob): Promise<void> {
    const event = job.kind === 'search' ? 'irc_download.search' : 'irc_download.download';
    const startedAt = Date.now();
    const what = job.kind === 'search' ? `query="${sanitizeLogValue(job.query ?? '')}"` : `bot="${sanitizeLogValue(job.entry?.bot ?? '')}"`;
    this.logger.log(`[${event}] [start] jobId=${job.id} userId=${job.userId} ${what} - IRC job started`);
    job.state = 'running';
    try {
      if (job.kind === 'search') await this.searchWithVariants(job);
      else await this.downloadWithRetries(job);
      job.state = 'done';
      const outcome = job.kind === 'search' ? `resultCount=${job.results?.length ?? 0}` : `sizeBytes=${job.received}`;
      this.logger.log(`[${event}] [end] jobId=${job.id} durationMs=${Date.now() - startedAt} ${outcome} - IRC job finished`);
    } catch (err) {
      const reason = err instanceof IrcJobError ? err.reason : err instanceof IrcSessionError ? 'disconnected' : 'error';
      const message = err instanceof Error ? err.message : String(err);
      Object.assign(job, { state: 'error', error: message, reason, status: message });
      this.logger.warn(
        `[${event}] [fail] jobId=${job.id} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} reason=${reason} error="${sanitizeLogValue(message)}" - IRC job failed`,
      );
    } finally {
      job.finishedAt = Date.now();
    }
  }

  private async ensureConnected(job: IrcJob): Promise<void> {
    if (this.session.ready) return;
    if (this.session.alive) this.session.close();
    job.status = `Connecting to ${this.cfg.host}`;
    await this.session.connect();
    job.status = `Joined ${this.cfg.channel}`;
  }

  private async searchWithVariants(job: IrcJob): Promise<void> {
    const first = job.query!;
    const wordings = [first, ...searchVariants(first, job.book ?? undefined)];
    for (const [i, q] of wordings.entries()) {
      job.query = q;
      try {
        await this.searchOnce(job);
      } catch (err) {
        if (i > 0 && err instanceof IrcJobError && err.reason === 'timeout') break;
        throw err;
      }
      if (job.results?.length) {
        if (q !== first) job.status = `${job.results.length} results (found with "${q}"; "${first}" found nothing).`;
        return;
      }
      if (i + 1 < wordings.length) job.status = `No results for "${q}". Trying "${wordings[i + 1]}"`;
    }
    job.query = first;
    job.results ??= [];
    job.status =
      wordings.length > 1
        ? `No results, even with ${wordings
            .slice(1)
            .map((w) => `"${w}"`)
            .join(', ')}.`
        : 'No results.';
  }

  /** Waits out a pause a bot asked for, then the gap since the last search, so the bot does not ignore us. */
  private async waitForSearchSlot(job: IrcJob): Promise<void> {
    for (;;) {
      const paused = this.pausedUntil - Date.now();
      const gap = this.lastSearchAt + this.cfg.searchGapMs - Date.now();
      const wait = Math.max(paused, gap);
      if (wait <= 0) break;
      job.status =
        paused > 0
          ? `Search bot asked us to wait, resuming in ${Math.ceil(paused / 1000)}s`
          : 'Waiting between searches so the search bot does not ignore us';
      await sleep(Math.min(wait, 1000));
    }
    this.lastSearchAt = Date.now();
  }

  private async sendSearch(job: IrcJob): Promise<void> {
    await this.waitForSearchSlot(job);
    await this.ensureConnected(job);
    this.session.send(`PRIVMSG ${this.cfg.channel} :${this.cfg.searchCommand} ${job.query}`);
  }

  private async searchOnce(job: IrcJob): Promise<void> {
    const events = new EventQueue('search');
    this.session.attach(events);
    try {
      await this.sendSearch(job);
      const startedAt = Date.now();
      job.status = `Searching for "${job.query}"`;
      let heard = false;
      let resent = 0;
      let deadline = Date.now() + this.cfg.searchTimeoutMs;
      let firstReply = Date.now() + this.cfg.searchReplyTimeoutMs;
      const label = () => `Searching for "${job.query}"${resent > 0 ? ' (asked again)' : ''}`;
      for (;;) {
        const until = heard ? deadline : Math.min(deadline, firstReply);
        const ev = await events.next(Math.min(until, Date.now() + STATUS_TICK_MS));
        if (!ev && Date.now() < until) {
          if (!heard) job.status = `${label()}: no answer from the search bot yet, giving up in ${Math.ceil((until - Date.now()) / 1000)}s`;
          continue;
        }
        if (!ev) {
          if (!heard && resent < 1 && Date.now() < deadline) {
            resent += 1;
            this.session.close('reconnecting');
            job.status = `${label()}: no answer, reconnecting and asking again`;
            await this.sendSearch(job);
            firstReply = Date.now() + this.cfg.searchReplyTimeoutMs;
            continue;
          }
          throw new IrcJobError(
            `No answer from the search bot in ${this.cfg.channel} on ${this.cfg.host} after ${Math.round((Date.now() - startedAt) / 1000)}s. The bot may be offline or ignoring this server; try again later.`,
            'timeout',
          );
        }
        if (ev.kind === 'disconnected') throw new IrcJobError(`Disconnected from IRC: ${ev.error}`, 'disconnected');
        if (ev.kind === 'left') continue;
        if (ev.kind === 'msg') {
          if (isServiceNotice(ev.nick, ev.text)) continue;
          heard = true;
          job.status = `${ev.nick}: ${ev.text}`;
          this.logger.log(
            `[irc_download.search_reply] [end] jobId=${job.id} nick="${sanitizeLogValue(ev.nick)}" text="${sanitizeLogValue(ev.text, 200)}" - search bot replied`,
          );
          const low = ev.text.toLowerCase();
          const wait = rateLimitWait(low);
          if (wait !== null && (wait > SHORT_WAIT_S || low.includes('ignor'))) {
            this.pausedUntil = Math.max(this.pausedUntil, Date.now() + (wait + 30) * 1000);
            throw new IrcJobError(`${ev.nick}: ${ev.text}`, 'flood');
          }
          if (wait !== null && resent < 3) {
            resent += 1;
            await sleep(Math.min(wait, SHORT_WAIT_S) * 1000);
            await this.sendSearch(job);
            deadline = Math.max(deadline, Date.now() + this.cfg.searchTimeoutMs);
            heard = false;
            firstReply = Date.now() + this.cfg.searchReplyTimeoutMs;
            continue;
          }
          if (NO_RESULTS_PATTERNS.some((p) => low.includes(p))) {
            job.results = [];
            job.status = 'No results.';
            return;
          }
          continue;
        }
        heard = true;
        job.status = 'Receiving search results';
        const dir = join(this.cfg.tmpDir, job.id);
        await mkdir(dir, { recursive: true });
        try {
          const path = join(dir, 'results.tmp');
          await receiveDcc(ev.offer, path, this.cfg.stallTimeoutMs);
          job.results = await parseResultsFile(await readFile(path)).catch((err: unknown) => {
            throw new IrcJobError(`Cannot read search results: ${err instanceof Error ? err.message : String(err)}`);
          });
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
        job.status = `${job.results.length} results.`;
        return;
      }
    } finally {
      this.session.detach(events);
    }
  }

  private async downloadWithRetries(job: IrcJob): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      job.received = 0;
      try {
        await this.ensureConnected(job);
        await this.downloadOnce(job);
        return;
      } catch (err) {
        const reason = err instanceof IrcJobError ? err.reason : err instanceof IrcSessionError ? 'disconnected' : null;
        if (!reason || !RETRY_REASONS.includes(reason) || attempt > DOWNLOAD_RETRIES) throw err;
        const wait = RETRY_BACKOFF_MS * attempt ** 2;
        job.status = `${err instanceof Error ? err.message : String(err)} Trying again in ${wait / 1000}s`;
        await sleep(wait);
      }
    }
  }

  private async downloadOnce(job: IrcJob): Promise<void> {
    const entry = job.entry!;
    const bot = entry.bot;
    if (this.session.botOnline(bot) === false) throw new IrcJobError(`${bot} is offline (not in ${this.cfg.channel}).`, 'offline');
    const events = new EventQueue('download', bot, entry.title);
    this.session.attach(events);
    const dir = join(this.cfg.tmpDir, job.id);
    try {
      this.session.send(`PRIVMSG ${this.cfg.channel} :${entry.request}`);
      job.status = `Requesting the book from ${bot}`;
      let deadline = Date.now() + this.cfg.downloadTimeoutMs;
      const giveUp = Date.now() + this.cfg.queueWaitMs;
      const wanted = safeFilename(entry.title).toLowerCase();
      for (;;) {
        const ev = await events.next(deadline);
        if (!ev) throw new IrcJobError('The bot did not send the book in time. It may be offline or busy.', 'timeout');
        if (ev.kind === 'disconnected') throw new IrcJobError(`Disconnected from IRC: ${ev.error}`, 'disconnected');
        if (ev.kind === 'left') {
          if (ev.nick.toLowerCase() === bot.toLowerCase()) throw new IrcJobError(`${bot} went offline.`, 'offline');
          continue;
        }
        if (ev.kind === 'msg') {
          if (ev.nick.toLowerCase() !== bot.toLowerCase()) continue;
          job.status = `${ev.nick}: ${ev.text}`;
          if (REFUSED_PATTERNS.some((p) => ev.text.toLowerCase().includes(p))) throw new IrcJobError(`${ev.nick}: ${ev.text}`, 'refused');
          deadline = Math.max(deadline, Math.min(Date.now() + this.cfg.downloadTimeoutMs, giveUp));
          continue;
        }
        const name = safeFilename(ev.offer.filename);
        if (ev.nick.toLowerCase() !== bot.toLowerCase() && name.toLowerCase() !== wanted) continue;
        await mkdir(dir, { recursive: true });
        job.status = `Downloading ${name}`;
        job.size = ev.offer.size;
        let path = join(dir, name);
        await receiveDcc(ev.offer, path, this.cfg.stallTimeoutMs, (received) => (job.received = received));
        path = await unpackSingleBook(path);
        if ((await stat(path)).size === 0) throw new IrcJobError('The bot sent an empty file.', 'bad_file');
        job.fileName = path.split('/').pop() ?? name;
        job.status = 'Saving to your library';
        await job.deliver!(path, job.fileName);
        job.status = `Downloaded ${job.fileName}.`;
        return;
      }
    } finally {
      this.session.detach(events);
      await rm(dir, { recursive: true, force: true });
    }
  }

  private ranking(job: IrcJob): [number, RankInfo][] {
    if (!job.results) return [];
    if (job.rankCache && Date.now() - job.rankCache.at < RANK_TTL_MS) return job.rankCache.ranking;
    const book = job.book ? { title: job.book.title, matchOf: job.book.matchOf } : undefined;
    const ranking = rankResults(job.results, {
      query: job.query ?? '',
      prefs: this.cfg.preferredFormats,
      book,
      online: (bot) => this.session.botOnline(bot),
      blocked: this.cfg.blockedBots,
    });
    job.rankCache = { at: Date.now(), ranking };
    return ranking;
  }

  private view(job: IrcJob): IrcJobView {
    const base: IrcJobView = {
      id: job.id,
      kind: job.kind,
      state: job.state,
      status: job.status,
      error: job.error,
      reason: job.reason,
      query: job.query,
      results: null,
      best: null,
      bestSure: false,
      title: job.entry?.title ?? null,
      bot: job.entry?.bot ?? null,
      fileName: job.fileName,
      received: job.received,
      size: job.size,
    };
    if (job.kind !== 'search' || !job.results) return base;
    const ranking = this.ranking(job);
    const results: IrcResultView[] = ranking.map(([index, info]) => {
      const e = job.results![index]!;
      return {
        index,
        bot: e.bot,
        title: e.title,
        size: e.size,
        ext: bookExt(e),
        bytes: sizeBytes(e.size),
        score: info.score,
        match: info.match,
        why: info.why,
        warn: info.warn,
      };
    });
    const best = ranking[0];
    return { ...base, results, best: best ? best[0] : null, bestSure: best ? !unsure(best[1]) : false };
  }
}

/** A zip holding exactly one book is replaced by the book. */
export async function unpackSingleBook(path: string): Promise<string> {
  if (extname(path).toLowerCase() !== '.zip') return path;
  let dir: unzipper.CentralDirectory;
  try {
    dir = await unzipper.Open.file(path);
  } catch {
    return path;
  }
  const files = dir.files.filter((f) => f.type === 'File');
  if (files.length !== 1) return path;
  const inner = files[0]!;
  if (!BOOK_EXTS.has(extname(inner.path).slice(1).toLowerCase())) return path;
  const target = join(path, '..', safeFilename(inner.path));
  if (target === path) return path;
  await pipeline(inner.stream(), createWriteStream(target));
  await rm(path, { force: true });
  return target;
}
