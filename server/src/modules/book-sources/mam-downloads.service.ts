import { ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'crypto';
import { createReadStream } from 'fs';

import type { MamDownload, MamDownloadAnswer, MamRequest } from '@bookorbit/types';

import type { MamDownloadRow } from '../../db/cloud-schema';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { HelperMailbox } from '../cloud-storage/helper-mailbox.service';
import { UploadService } from '../upload/upload.service';
import { UserService } from '../user/user.service';
import { BookSourcesAccess } from './book-sources-access.service';
import { MamDownloadNotifier } from './mam-download-notifier.service';
import { MamDownloadsRepository } from './mam-downloads.repository';
import { MamSearchService, QUIET_MS } from './mam-search.service';
import { MamSwitch } from './mam-switch.service';
import { clearMatch, scoreFile } from './match-text';

const PASS_MS = 60_000;
const MAX_PER_PASS = 100;

const errorFields = (err: unknown) =>
  `errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}"`;

/**
 * Torrents fetched for books by the MyAnonamouse helper. The state of a download is whatever the
 * helper last wrote to the bucket, so it survives restarts and a server that sleeps in between.
 */
@Injectable()
export class MamDownloadsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MamDownloadsService.name);
  /** Downloads whose file is being added to the book right now. */
  private readonly adding = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private passing = false;

  constructor(
    private readonly mamSwitch: MamSwitch,
    private readonly mailbox: HelperMailbox,
    private readonly repo: MamDownloadsRepository,
    private readonly searches: MamSearchService,
    private readonly access: BookSourcesAccess,
    private readonly moduleRef: ModuleRef,
    private readonly notifier: MamDownloadNotifier,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.mamSwitch.available()) return;
    void this.pass();
    this.timer = setInterval(() => void this.pass(), PASS_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Brings in files that became ready while nobody had the book open. */
  async pass(): Promise<void> {
    if (this.passing) return;
    this.passing = true;
    try {
      if (!(await this.mamSwitch.enabled())) return;
      for (const row of await this.repo.underWay(MAX_PER_PASS)) await this.advance(row, true);
    } catch (err) {
      this.logger.warn(`[mam_download.pass] [fail] ${errorFields(err)} - downloads could not be checked`);
    } finally {
      this.passing = false;
    }
  }

  async start(bookId: number, searchId: string, torrentId: number, useWedge: boolean, user: RequestUser): Promise<MamDownload> {
    await this.access.book(bookId, user);
    this.access.assertMayAddFiles(user);
    const { title, freeleech } = this.searches.torrent(bookId, searchId, torrentId, user);
    const id = randomUUID();
    const row = await this.repo.start({ id, bookId, userId: user.id, torrentId, title: title.slice(0, 500) });
    if (!row) throw new ConflictException('A download for this book is already under way');
    try {
      const wedge = useWedge && !freeleech;
      await this.mailbox.send(id, { kind: 'download', id, torrentId, file: null, wedge } satisfies MamRequest);
    } catch (err) {
      await this.repo.remove(id);
      throw err;
    }
    this.logger.log(`[mam_download.fetch] [start] bookId=${bookId} userId=${user.id} torrentId=${torrentId} downloadId=${id} - download requested`);
    return this.view(row, null);
  }

  async status(bookId: number, user: RequestUser): Promise<MamDownload | null> {
    await this.access.book(bookId, user);
    const row = await this.repo.ofBook(bookId);
    return row && this.advance(row, false);
  }

  async chooseFile(bookId: number, path: string, user: RequestUser): Promise<void> {
    await this.access.book(bookId, user);
    this.access.assertMayAddFiles(user);
    const row = await this.repo.ofBook(bookId);
    const answer = row && !row.error ? await this.mailbox.answer<MamDownloadAnswer>(row.id) : null;
    if (!row || !answer?.files.some((file) => file.path === path)) throw new NotFoundException('This file is not in the torrent');
    await this.pick(row, path);
  }

  /** Dismisses a failure, or stops waiting. qBittorrent keeps the torrent, because it has to be seeded. */
  async stop(bookId: number, user: RequestUser): Promise<void> {
    await this.access.book(bookId, user);
    this.access.assertMayAddFiles(user);
    const row = await this.repo.ofBook(bookId);
    if (!row) return;
    if (this.adding.has(row.id)) throw new ConflictException('The file is being added to the book');
    await this.mailbox.clear(row.id);
    await this.repo.remove(row.id);
  }

  private pick(row: MamDownloadRow, path: string): Promise<void> {
    return this.mailbox.send(row.id, { kind: 'download', id: row.id, torrentId: row.torrentId, file: path, wedge: false } satisfies MamRequest);
  }

  /** Acts on what the helper last wrote, and says how it stands. */
  private async advance(row: MamDownloadRow, wait: boolean): Promise<MamDownload> {
    if (row.error || this.adding.has(row.id)) return this.view(row, null);
    const answer = await this.mailbox.answer<MamDownloadAnswer>(row.id);
    if (answer?.state === 'error') {
      const error = answer.error ?? 'The helper gave no reason';
      await this.fail(row, error);
      return this.view({ ...row, error }, answer);
    }
    if (answer?.state === 'choose') {
      const path = await this.obviousFile(row.bookId, answer);
      if (path) await this.pick(row, path);
      else if (!row.askedAt && (await this.repo.markAsked(row.id))) await this.notifier.needsChoice(row);
    }
    if (answer?.state === 'copied' && !this.adding.has(row.id)) {
      this.adding.add(row.id);
      const added = this.add(row, answer.fileName ?? 'book').finally(() => this.adding.delete(row.id));
      if (wait) await added;
    }
    return this.view(row, answer);
  }

  /** The one file named like the book, in a torrent with several books. */
  private async obviousFile(bookId: number, { files }: MamDownloadAnswer): Promise<string | null> {
    const book = await this.access.find(bookId);
    if (!book) return null;
    const ranked = files.map((file) => ({ key: file.path, size: file.sizeBytes, score: scoreFile(book, file.path) }));
    return clearMatch(ranked.sort((a, b) => b.score - a.score))?.key ?? null;
  }

  private async add(row: MamDownloadRow, fileName: string): Promise<void> {
    const { id, bookId, userId } = row;
    const startedAt = Date.now();
    try {
      const user = await this.moduleRef.get(UserService, { strict: false }).findByIdWithPermissions(userId);
      if (!user?.active) throw new NotFoundException('The account that asked for this file is gone');
      this.access.assertMayAddFiles(user);
      await this.mailbox.withFile(id, (path) =>
        this.moduleRef.get(UploadService, { strict: false }).addFileToBook(bookId, fileName, createReadStream(path), user),
      );
    } catch (err) {
      this.logger.warn(
        `[mam_download.fetch] [fail] bookId=${bookId} downloadId=${id} durationMs=${Date.now() - startedAt} ${errorFields(err)} - file not added`,
      );
      await this.fail(row, err instanceof Error ? err.message : String(err)).catch(() => undefined);
      return;
    }
    this.logger.log(`[mam_download.fetch] [end] bookId=${bookId} downloadId=${id} durationMs=${Date.now() - startedAt} - file added to the book`);
    await this.repo.remove(id);
    await this.clear(id);
    await this.notifier.ready(row);
  }

  private async fail(row: MamDownloadRow, error: string): Promise<void> {
    const failedNow = await this.repo.fail(row.id, error.slice(0, 500));
    await this.clear(row.id);
    if (failedNow) await this.notifier.failed(row, error.slice(0, 500));
  }

  /** The download is settled by now, so leftovers in the bucket must not turn it into a failure. */
  private async clear(id: string): Promise<void> {
    try {
      await this.mailbox.clear(id);
    } catch (err) {
      this.logger.warn(`[mam_download.clear] [fail] downloadId=${id} ${errorFields(err)} - files left in the bucket`);
    }
  }

  private view(row: MamDownloadRow, answer: MamDownloadAnswer | null): MamDownload {
    const base = { title: row.title, percent: answer?.percent ?? 0, seeders: answer?.seeders ?? 0, files: answer?.files ?? [], helperQuiet: false };
    if (row.error) return { ...base, state: 'error', error: row.error };
    if (this.adding.has(row.id)) return { ...base, state: 'adding', error: null };
    if (!answer) return { ...base, state: 'waiting', error: null, helperQuiet: Date.now() - row.createdAt.getTime() > QUIET_MS };
    return { ...base, state: answer.state, error: answer.error };
  }
}
