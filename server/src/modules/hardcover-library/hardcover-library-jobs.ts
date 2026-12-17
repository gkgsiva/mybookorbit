import { ConflictException, Injectable } from '@nestjs/common';

import type { HardcoverLibraryJobKind, HardcoverLibraryJobStatus } from '@bookorbit/types';

export interface JobHandle {
  setTotal(total: number): void;
  step(message?: string): void;
  message(message: string): void;
}

const RUNNING_MESSAGES: Record<HardcoverLibraryJobKind, string> = {
  sync: 'A Hardcover sync is already running',
  match: 'Matching is already running',
  collection: 'A collection is already being filled from a folder',
};

const IDLE: HardcoverLibraryJobStatus = { kind: null, state: 'idle', message: null, total: 0, processed: 0, startedAt: null, finishedAt: null };

/**
 * One background job of each kind per Hardcover library at a time (a sync, or a run of matches), with progress the
 * page polls. Kept in memory: a restarted dyno forgets a running job, and running it again picks
 * up where it stopped because both jobs skip work that is already done.
 */
@Injectable()
export class HardcoverLibraryJobs {
  private readonly jobs = new Map<string, HardcoverLibraryJobStatus>();

  private key(libraryId: number, kind: HardcoverLibraryJobKind): string {
    return `${libraryId}:${kind}`;
  }

  status(libraryId: number, kind: HardcoverLibraryJobKind): HardcoverLibraryJobStatus {
    return { ...(this.jobs.get(this.key(libraryId, kind)) ?? IDLE) };
  }

  isRunning(libraryId: number, kind: HardcoverLibraryJobKind): boolean {
    return this.jobs.get(this.key(libraryId, kind))?.state === 'running';
  }

  /** Starts work in the background; refuses while another job of the library runs. */
  start(libraryId: number, kind: HardcoverLibraryJobKind, work: (job: JobHandle) => Promise<string>): HardcoverLibraryJobStatus {
    if (this.isRunning(libraryId, kind)) throw new ConflictException(RUNNING_MESSAGES[kind]);
    const status: HardcoverLibraryJobStatus = {
      kind,
      state: 'running',
      message: 'Starting',
      total: 0,
      processed: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.jobs.set(this.key(libraryId, kind), status);
    const handle: JobHandle = {
      setTotal: (total) => (status.total = total),
      step: (message) => {
        status.processed += 1;
        if (message) status.message = message;
      },
      message: (message) => (status.message = message),
    };
    void work(handle)
      .then((message) => Object.assign(status, { state: 'done', message, finishedAt: new Date().toISOString() }))
      .catch((err: unknown) =>
        Object.assign(status, { state: 'error', message: err instanceof Error ? err.message : String(err), finishedAt: new Date().toISOString() }),
      );
    return { ...status };
  }
}
