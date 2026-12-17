import { Injectable, Logger, OnApplicationBootstrap, OnModuleInit } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { LibraryLifecycleService, type LibraryLifecycleFollowUp, type LibraryLifecycleListener } from '../library/library-lifecycle.service';
import { HardcoverLibraryRepository } from './hardcover-library.repository';

/**
 * Deleting a Hardcover library cascades to its shelves, but the collections the sync made for them
 * are the user's and stay behind, empty. They go once the library is gone, and at startup for
 * libraries deleted before this existed.
 */
@Injectable()
export class HardcoverLibraryLifecycleListener implements LibraryLifecycleListener, OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(HardcoverLibraryLifecycleListener.name);

  constructor(
    private readonly lifecycle: LibraryLifecycleService,
    private readonly repo: HardcoverLibraryRepository,
  ) {}

  onModuleInit(): void {
    this.lifecycle.register(this);
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.removeLeftoverCollections();
  }

  async prepareLibraryDelete(library: { id: number }): Promise<LibraryLifecycleFollowUp | void> {
    if (!(await this.repo.findLibrary(library.id))) return;
    return () => this.removeLeftoverCollections();
  }

  private async removeLeftoverCollections(): Promise<void> {
    const event = 'hardcover_library.cleanup_collections';
    const startedAt = Date.now();
    try {
      const removed = await this.repo.deleteLeftoverHardcoverCollections();
      if (removed > 0) {
        this.logger.log(`[${event}] [end] durationMs=${Date.now() - startedAt} removedCount=${removed} - leftover Hardcover collections removed`);
      }
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - leftover collection cleanup failed`,
      );
    }
  }
}
