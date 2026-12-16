import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { from, Observable, switchMap } from 'rxjs';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AppDataMirrorService } from './app-data-mirror.service';
import { BookFileSyncService } from './book-file-sync.service';
import { BucketMountService } from './bucket-mount.service';
import { CloudStorageSettings } from './cloud-storage.settings';
import { hydrationRuleFor, type HydrationRule } from './hydration-routes';

function positiveInt(value: unknown): number | null {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/** Fetches the book files and app data a route is about to read from local disk. Runs after the auth guard. */
@Injectable()
export class CloudHydrationInterceptor implements NestInterceptor {
  private readonly logger = new Logger(CloudHydrationInterceptor.name);

  constructor(
    private readonly settings: CloudStorageSettings,
    private readonly bookFiles: BookFileSyncService,
    private readonly appData: AppDataMirrorService,
    private readonly bucketMount: BucketMountService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (!this.settings.enabled || context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<FastifyRequest & { user?: { id?: number } }>();
    const rule = hydrationRuleFor(request.method, request.routeOptions?.url);
    if (!rule) return next.handle();
    return from(this.hydrate(rule, request)).pipe(switchMap(() => next.handle()));
  }

  private async hydrate(rule: HydrationRule, request: FastifyRequest & { user?: { id?: number } }): Promise<void> {
    const params = (request.params ?? {}) as Record<string, string>;
    const query = (request.query ?? {}) as Record<string, unknown>;
    try {
      const fileId = rule.fileParam ? positiveInt(params[rule.fileParam]) : rule.fileQuery ? positiveInt(query[rule.fileQuery]) : null;
      const bookId = rule.bookParam ? positiveInt(params[rule.bookParam]) : null;
      if (fileId) await this.bookFiles.ensureLocal(fileId);
      else if (bookId) await this.bookFiles.ensureBookLocal(bookId, { includeAudio: rule.includeAudio });
      const dir = rule.appDataDir?.(params, request.user?.id ?? null);
      if (dir) await this.appData.hydrateRelativeDir(dir);
      const folder = rule.folderQuery ? query[rule.folderQuery] : undefined;
      if (typeof folder === 'string' && folder.trim()) await this.bucketMount.mirror(folder.trim());
    } catch (err) {
      // The handler still runs: it reports a missing file the way it always has.
      this.logger.warn(
        `[cloud_storage.hydrate_route] [fail] route="${sanitizeLogValue(request.routeOptions?.url ?? '')}" errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - route hydration failed`,
      );
    }
  }
}
