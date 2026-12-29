import { ForbiddenException, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import { Permission, type AutoMatchState } from '@bookorbit/types';

import { PermissionService } from '../../common/services/permission.service';
import type { RequestUser } from '../../common/types/request-user';
import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { SYSTEM_TIME_ZONE } from '../../common/utils/timezone.utils';
import type { BucketAutoMatchLibrary } from '../../db/cloud-schema';
import { BucketFilesService } from '../cloud-storage/bucket-files.service';
import { UserService } from '../user/user.service';
import { isSurely, nightOf } from './auto-match-check';
import { AutoMatchRepository, pairOf } from './auto-match.repository';
import { BookSourcesAccess } from './book-sources-access.service';
import { BookSourcesRepository } from './book-sources.repository';
import { BucketCopyQueue, type CopyTask } from './bucket-copy-queue.service';
import { BucketReadError, hasReadableDetails, readFileDetails } from './bucket-file-details';
import { BucketMatchService, describeBucketFile, soleClaims, type ClearClaim } from './bucket-match.service';
import { EBOOK_FORMATS, formatOf } from './bucket-scan.service';

/** Leaves a server that was woken by a visit time to answer it first. */
const FIRST_LOOK_MS = 2 * 60_000;
const LOOK_MS = 10 * 60_000;
const READ_CONCURRENCY = 4;
const MAX_ATTEMPTS = 3;
const RECENT = 20;

/**
 * Gives books without a file the bucket files that are clearly theirs, once a night. It looks whether a
 * check is due rather than waking at a fixed time, because the server may be asleep at night: the check
 * then runs soon after the next start, and one that a restart cut short goes on.
 */
@Injectable()
export class AutoMatchService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AutoMatchService.name);
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly repo: AutoMatchRepository,
    private readonly books: BookSourcesRepository,
    private readonly matches: BucketMatchService,
    private readonly queue: BucketCopyQueue,
    private readonly bucket: BucketFilesService,
    private readonly access: BookSourcesAccess,
    private readonly permissions: PermissionService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onApplicationBootstrap(): void {
    if (this.bucket.enabled()) this.lookIn(FIRST_LOOK_MS);
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private lookIn(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.runDue().finally(() => this.lookIn(LOOK_MS)), delay);
    this.timer.unref();
  }

  async state(libraryId: number, user: RequestUser): Promise<AutoMatchState> {
    const scope = await this.matches.scope(libraryId, user);
    const [library, rows] = await Promise.all([this.repo.library(libraryId), this.repo.recent(scope, RECENT)]);
    const recent = rows.map(({ key, at, ...row }) => {
      const { name, folder } = describeBucketFile({ key, size: 0 });
      return { ...row, fileName: name, folder, at: at.toISOString() };
    });
    return { enabled: library !== null, checkedAt: library?.checkedAt?.toISOString() ?? null, error: library?.error ?? null, recent };
  }

  async set(libraryId: number, enabled: boolean, user: RequestUser): Promise<AutoMatchState> {
    await this.matches.scope(libraryId, user);
    this.access.assertMayAddFiles(user);
    if (enabled) await this.repo.turnOn(libraryId, user.id);
    else await this.repo.turnOff(libraryId);
    this.logger.log(`[book_sources.auto_match_switch] [end] libraryId=${libraryId} userId=${user.id} enabled=${enabled} - nightly matching switched`);
    return this.state(libraryId, user);
  }

  async runDue(now = new Date()): Promise<void> {
    try {
      const tonight = nightOf(now, SYSTEM_TIME_ZONE);
      for (const library of await this.repo.libraries()) {
        if (this.stopped) return;
        if (nightOf(library.checkedAt ?? library.createdAt, SYSTEM_TIME_ZONE) < tonight) await this.check(library);
      }
    } catch (err) {
      const { name, message } = err instanceof Error ? err : new Error(String(err));
      this.logger.warn(`[book_sources.auto_match_due] [fail] errorClass=${name} error="${sanitizeLogValue(message)}" - due checks could not be run`);
    }
  }

  private async check({ libraryId, userId }: BucketAutoMatchLibrary): Promise<void> {
    const event = 'book_sources.auto_match';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${userId} - matching new bucket files`);
    try {
      const user = await this.actingUser(userId);
      const claims = await this.openClaims(libraryId, user);
      const sure = await mapWithConcurrency(claims, READ_CONCURRENCY, (claim) => this.isSure(claim));
      const { sole, contestedCount } = soleClaims(claims.filter((_, i) => sure[i]));
      const queued = this.queue.add(
        libraryId,
        sole.map((claim) => this.task(libraryId, claim)),
        user,
      );
      if (queued > 0) await this.queue.idle(libraryId);
      await this.repo.finishCheck(libraryId, null);
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} durationMs=${Date.now() - startedAt} candidateCount=${claims.length} queuedCount=${queued} contestedCount=${contestedCount} - new bucket files matched`,
      );
    } catch (err) {
      const { name, message } = err instanceof Error ? err : new Error(String(err));
      this.logger.warn(
        `[${event}] [fail] libraryId=${libraryId} durationMs=${Date.now() - startedAt} errorClass=${name} error="${sanitizeLogValue(message)}" - matching new bucket files failed`,
      );
      await this.repo.finishCheck(libraryId, message.slice(0, 300));
    }
  }

  private async actingUser(userId: number): Promise<RequestUser> {
    const user = await this.moduleRef.get(UserService, { strict: false }).findByIdWithPermissions(userId);
    if (!user?.active || !this.permissions.userHas(user, Permission.ManageLibraries)) {
      throw new ForbiddenException('The person who turned this on may no longer manage libraries');
    }
    this.access.assertMayAddFiles(user);
    return user;
  }

  private async openClaims(libraryId: number, user: RequestUser): Promise<ClearClaim[]> {
    const claims = await this.matches.clearClaims(await this.matches.scope(libraryId, user));
    if (claims.length === 0) return claims;
    const [unavailable, givenUp] = await Promise.all([
      this.repo.unavailableKeys(libraryId, [...new Set(claims.map(({ file }) => file.key))]),
      this.repo.givenUp(libraryId, MAX_ATTEMPTS),
    ]);
    return claims.filter(
      ({ book, file }) => EBOOK_FORMATS.has(formatOf(file.key)) && !unavailable.has(file.key) && !givenUp.has(pairOf(file.key, book.bookId)),
    );
  }

  /** A file the store would not give is left for the next night. */
  private async isSure({ book, file: { key, size } }: ClearClaim): Promise<boolean> {
    const format = formatOf(key);
    if (!hasReadableDetails(format)) return isSurely(book, key, null);
    try {
      return isSurely(book, key, await readFileDetails(format, size, (start, end) => this.bucket.readRange(key, start, end)));
    } catch (err) {
      if (!(err instanceof BucketReadError)) throw err;
      this.logger.warn(
        `[book_sources.read_file] [fail] key="${sanitizeLogValue(key)}" errorClass=${err.name} error="${sanitizeLogValue(err.message)}" - bucket file not read`,
      );
      return false;
    }
  }

  private task(libraryId: number, { book: { bookId }, file: { key } }: ClearClaim): CopyTask {
    return {
      bookId,
      key,
      before: async () => {
        if (!(await this.repo.library(libraryId)) || (await this.books.hasFile(bookId))) return false;
        await this.repo.beginAttempt(libraryId, key, bookId);
        return true;
      },
      after: (error) => this.repo.endAttempt(key, bookId, error),
    };
  }
}
