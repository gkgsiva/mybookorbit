import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';

import { appConfig } from '../../config/config';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import { UserService } from '../user/user.service';
import { HardcoverLibraryJobs } from './hardcover-library-jobs';
import { HardcoverLibraryRepository, type ScheduledLibrary } from './hardcover-library.repository';
import { HardcoverLibraryService } from './hardcover-library.service';

const TICK_MS = 15 * 60_000;
const FIRST_TICK_MS = 2 * 60_000;
export const AUTO_SYNC_EVERY_MS = 24 * 60 * 60_000;
export const AUTO_MATCH_EVERY_MS = 6 * 60 * 60_000;

/** What a library is due for at a moment: a Hardcover sync (which matches afterwards), a bucket check, or nothing. */
export function dueWork(library: ScheduledLibrary, now: number): 'sync' | 'match' | null {
  if (library.autoSync && (!library.lastSyncedAt || now - library.lastSyncedAt.getTime() >= AUTO_SYNC_EVERY_MS)) return 'sync';
  if (library.autoMatch && (!library.lastAutoMatchAt || now - library.lastAutoMatchAt.getTime() >= AUTO_MATCH_EVERY_MS)) return 'match';
  return null;
}

/**
 * Keeps Hardcover libraries current without a button press: a Hardcover sync once a day, and a look
 * through the bucket for new files every few hours. Runs while the dyno is awake; an Eco dyno that
 * slept catches up on its first check after waking.
 */
@Injectable()
export class HardcoverLibrarySchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(HardcoverLibrarySchedulerService.name);
  private first: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;

  constructor(
    private readonly repo: HardcoverLibraryRepository,
    private readonly jobs: HardcoverLibraryJobs,
    private readonly service: HardcoverLibraryService,
    private readonly moduleRef: ModuleRef,
    @Inject(appConfig.KEY) private readonly app: ConfigType<typeof appConfig>,
  ) {}

  onApplicationBootstrap(): void {
    // Tests drive tick() themselves; a timer would reach out to Hardcover for libraries other tests left behind.
    if (this.app.nodeEnv === 'test') return;
    this.first = setTimeout(() => void this.tick(), FIRST_TICK_MS);
    this.first.unref();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = Date.now()): Promise<number> {
    if (this.ticking) return 0;
    this.ticking = true;
    let started = 0;
    try {
      for (const library of await this.repo.scheduledLibraries()) {
        const work = dueWork(library, now);
        if (!work || this.jobs.isRunning(library.libraryId, 'sync') || this.jobs.isRunning(library.libraryId, 'match')) continue;
        const owner = await this.owner(library.userId);
        if (!owner) continue;
        try {
          if (work === 'sync') await this.service.startSyncFor(library.libraryId, owner);
          else await this.service.autoMatchInBackground(library.libraryId, owner);
          started++;
        } catch (err) {
          this.logger.warn(
            `[hardcover_library.schedule] [fail] libraryId=${library.libraryId} work=${work} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - scheduled work not started`,
          );
        }
      }
      return started;
    } finally {
      this.ticking = false;
    }
  }

  private async owner(userId: number): Promise<RequestUser | null> {
    const user = await this.moduleRef.get(UserService, { strict: false }).findByIdWithPermissions(userId);
    return user?.active ? user : null;
  }
}
