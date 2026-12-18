import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { existsSync } from 'fs';
import { mkdir, rmdir } from 'fs/promises';
import { join } from 'path';

import {
  DEFAULT_HARDCOVER_LIBRARY_INCLUDE,
  type HardcoverBucketFile,
  type HardcoverFolderFilesPage,
  type HardcoverLibraryInclude,
  type HardcoverLibraryJobStatus,
  type HardcoverLibrarySummary,
  type HardcoverMatchedPage,
  type HardcoverNextBook,
  type HardcoverSeriesCandidate,
  type HardcoverSeriesLinkFilter,
  type HardcoverSeriesLinkPage,
  type HardcoverSeriesPage,
  type HardcoverStatusSyncState,
  type HardcoverUnmatchedPage,
} from '@bookorbit/types';

import { storageConfig } from '../../config/config';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import type { HardcoverLibraryRow } from '../../db/cloud-schema';
import { CloudBucketLinkService } from '../cloud-storage/cloud-bucket-link.service';
import { HardcoverSettingsService } from '../hardcover/hardcover-settings.service';
import { IrcDownloadService } from '../irc-download/irc-download.service';
import { LibraryService } from '../library/library.service';
import type { CreateLibraryDto } from '../library/dto/create-library.dto';
import { cleanToken, HardcoverLibraryApi } from './hardcover-library.api';
import { HardcoverLibraryJobs } from './hardcover-library-jobs';
import { HardcoverLibraryMatchService } from './hardcover-library-match.service';
import { HardcoverLibraryProgressService } from './hardcover-library-progress.service';
import { HardcoverLibraryRepository } from './hardcover-library.repository';
import { HardcoverLibrarySyncService } from './hardcover-library-sync.service';
import { HardcoverSeriesGapsService } from './hardcover-series-gaps.service';
import { scurryConfig } from './scurry.config';
import type {
  CreateHardcoverLibraryDto,
  FolderCollectionDto,
  UpdateHardcoverLibraryDto,
  UpdateHardcoverSeriesLinkDto,
} from './dto/hardcover-library.dto';

export const HARDCOVER_LIBRARIES_DIR = 'hardcover-libraries';
const LIBRARY_ICON = 'BookMarked';
const FOLDER_COLLECTION_ICON = 'FolderOpen';

/** "" for the whole bucket, otherwise a folder path ending in "/". */
export function normalizeBucketPrefix(value: string | undefined): string {
  const trimmed = (value ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.split('/').some((part) => part === '' || part === '.' || part === '..')) throw new BadRequestException('That is not a bucket folder');
  return `${trimmed}/`;
}

export function folderSlug(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'hardcover'
  );
}

/** A library built from a Hardcover account: create it, read its state, change its settings, sync it. */
@Injectable()
export class HardcoverLibraryService {
  private readonly logger = new Logger(HardcoverLibraryService.name);

  constructor(
    private readonly repo: HardcoverLibraryRepository,
    private readonly api: HardcoverLibraryApi,
    private readonly sync: HardcoverLibrarySyncService,
    private readonly matcher: HardcoverLibraryMatchService,
    private readonly jobs: HardcoverLibraryJobs,
    private readonly bucket: CloudBucketLinkService,
    private readonly libraries: LibraryService,
    private readonly progress: HardcoverLibraryProgressService,
    private readonly hardcoverSettings: HardcoverSettingsService,
    private readonly irc: IrcDownloadService,
    private readonly seriesGaps: HardcoverSeriesGapsService,
    @Inject(storageConfig.KEY) private readonly paths: ConfigType<typeof storageConfig>,
    @Inject(scurryConfig.KEY) private readonly scurry: ConfigType<typeof scurryConfig>,
  ) {}

  /** The Hardcover library, after checking the user owns it (or is a superuser). */
  async owned(libraryId: number, user: RequestUser): Promise<HardcoverLibraryRow & { libraryName: string }> {
    const library = await this.repo.findLibrary(libraryId);
    if (!library) throw new NotFoundException('This is not a Hardcover library');
    if (library.userId !== user.id && !user.isSuperuser) throw new ForbiddenException('This Hardcover library belongs to someone else');
    await this.libraries.verifyAccess(user, libraryId);
    return library;
  }

  async libraryIds(user: RequestUser): Promise<number[]> {
    return this.repo.libraryIdsForUser(user.id);
  }

  async create(dto: CreateHardcoverLibraryDto, user: RequestUser): Promise<HardcoverLibrarySummary> {
    const event = 'hardcover_library.create';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] userId=${user.id} - Hardcover library creation started`);
    const token = cleanToken(dto.apiToken);
    const bucketPrefix = normalizeBucketPrefix(dto.bucketPrefix);
    const include: HardcoverLibraryInclude = { ...DEFAULT_HARDCOVER_LIBRARY_INCLUDE, ...dto.include };
    const me = await this.api.me(token);

    const parent = join(this.paths.libraryBrowseRoot, HARDCOVER_LIBRARIES_DIR);
    const slug = folderSlug(dto.name);
    let folder = join(parent, slug);
    for (let n = 2; existsSync(folder); n++) folder = join(parent, `${slug}-${n}`);
    await mkdir(folder, { recursive: true });

    let libraryId: number;
    try {
      const library = await this.libraries.create({
        name: dto.name,
        icon: LIBRARY_ICON,
        folders: [folder],
        organizationMode: 'book_per_folder',
      } as CreateLibraryDto);
      libraryId = library.id;
    } catch (err) {
      await rmdir(folder).catch(() => undefined);
      this.logger.warn(
        `[${event}] [fail] userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - library creation failed`,
      );
      throw err;
    }

    await this.repo.insertLibrary({
      libraryId,
      userId: user.id,
      apiToken: token,
      hardcoverUsername: me.username,
      bucketPrefix,
      include,
      autoSync: dto.autoSync ?? true,
      autoMatch: dto.autoMatch ?? true,
    });
    this.startSync(libraryId, user);
    this.logger.log(`[${event}] [end] userId=${user.id} libraryId=${libraryId} durationMs=${Date.now() - startedAt} - Hardcover library created`);
    return this.summary(libraryId, user);
  }

  async summary(libraryId: number, user: RequestUser): Promise<HardcoverLibrarySummary> {
    const library = await this.owned(libraryId, user);
    const counts = await this.repo.counts(libraryId);
    return {
      libraryId,
      libraryName: library.libraryName,
      hardcoverUsername: library.hardcoverUsername,
      bucketPrefix: library.bucketPrefix,
      include: { ...DEFAULT_HARDCOVER_LIBRARY_INCLUDE, ...library.include },
      ...counts,
      lastSyncedAt: library.lastSyncedAt?.toISOString() ?? null,
      lastSyncError: library.lastSyncError,
      cloudStorageEnabled: this.bucket.enabled(),
      ircEnabled: this.irc.enabled(),
      scurryUrl: this.scurry.url,
      autoSync: library.autoSync,
      autoMatch: library.autoMatch,
      lastAutoMatchAt: library.lastAutoMatchAt?.toISOString() ?? null,
      lastAutoMatchCount: library.lastAutoMatchCount,
      syncJob: this.jobs.status(libraryId, 'sync'),
      matchJob: this.matcher.status(libraryId),
      collectionJob: this.jobs.status(libraryId, 'collection'),
    };
  }

  async update(libraryId: number, dto: UpdateHardcoverLibraryDto, user: RequestUser): Promise<HardcoverLibrarySummary> {
    const library = await this.owned(libraryId, user);
    const values: Partial<HardcoverLibraryRow> = {};
    if (dto.apiToken !== undefined) {
      const token = cleanToken(dto.apiToken);
      values.hardcoverUsername = (await this.api.me(token)).username;
      values.apiToken = token;
    }
    if (dto.bucketPrefix !== undefined) values.bucketPrefix = normalizeBucketPrefix(dto.bucketPrefix);
    if (dto.autoSync !== undefined) values.autoSync = dto.autoSync;
    if (dto.autoMatch !== undefined) values.autoMatch = dto.autoMatch;
    if (dto.include !== undefined) values.include = { ...DEFAULT_HARDCOVER_LIBRARY_INCLUDE, ...library.include, ...dto.include };
    if (Object.keys(values).length > 0) await this.repo.updateLibrary(libraryId, values);
    return this.summary(libraryId, user);
  }

  async startSyncFor(libraryId: number, user: RequestUser): Promise<HardcoverLibraryJobStatus> {
    await this.owned(libraryId, user);
    return this.startSync(libraryId, user);
  }

  private startSync(libraryId: number, user: RequestUser): HardcoverLibraryJobStatus {
    return this.jobs.start(libraryId, 'sync', async (job) => {
      const outcome = await this.sync.sync(libraryId, user, job);
      const parts = [`${outcome.created} new books`, `${outcome.shelves} lists and series`];
      if (outcome.removed > 0) parts.push(`${outcome.removed} removed`);
      if (outcome.failed > 0) parts.push(`${outcome.failed} to retry on the next sync`);
      const library = await this.repo.findLibrary(libraryId);
      if (library?.autoMatch && this.bucket.enabled()) {
        job.message('Looking for new bucket files');
        const queued = await this.runAutoMatch(libraryId, library.bucketPrefix, user);
        if (queued > 0) parts.push(`${queued} books queued for matching`);
      }
      return `Synced: ${parts.join(', ')}.`;
    });
  }

  /** The scheduler's bucket check: matches books still waiting for a file to new files that clearly fit. */
  async autoMatchInBackground(libraryId: number, user: RequestUser): Promise<number> {
    const library = await this.owned(libraryId, user);
    if (!this.bucket.enabled()) {
      await this.repo.updateLibrary(libraryId, { lastAutoMatchAt: new Date(), lastAutoMatchCount: 0 });
      return 0;
    }
    return this.runAutoMatch(libraryId, library.bucketPrefix, user);
  }

  private async runAutoMatch(libraryId: number, bucketPrefix: string, user: RequestUser): Promise<number> {
    const { queued } = await this.matcher.autoMatch(libraryId, bucketPrefix, undefined, user);
    await this.repo.updateLibrary(libraryId, { lastAutoMatchAt: new Date(), lastAutoMatchCount: queued });
    return queued;
  }

  async bucketFolders(prefix: string | undefined): Promise<string[]> {
    if (!this.bucket.enabled()) return [];
    return this.bucket.listFolders(normalizeBucketPrefix(prefix));
  }

  async unmatched(libraryId: number, page: number, size: number, q: string | undefined, user: RequestUser): Promise<HardcoverUnmatchedPage> {
    const library = await this.owned(libraryId, user);
    return this.matcher.unmatched(libraryId, library.bucketPrefix, page, size, q);
  }

  async searchFiles(libraryId: number, q: string, user: RequestUser): Promise<HardcoverBucketFile[]> {
    const library = await this.owned(libraryId, user);
    return this.matcher.searchFiles(library.bucketPrefix, q);
  }

  async match(libraryId: number, bookId: number, objectKey: string, replace: boolean, user: RequestUser): Promise<HardcoverLibraryJobStatus> {
    await this.owned(libraryId, user);
    return this.matcher.enqueue(libraryId, [{ bookId, objectKey, replace }], user);
  }

  async matched(libraryId: number, page: number, size: number, q: string | undefined, user: RequestUser): Promise<HardcoverMatchedPage> {
    await this.owned(libraryId, user);
    return this.matcher.matched(libraryId, page, size, q);
  }

  async unmatch(libraryId: number, bookId: number, user: RequestUser): Promise<HardcoverLibrarySummary> {
    await this.owned(libraryId, user);
    await this.matcher.unmatch(libraryId, bookId, user);
    return this.summary(libraryId, user);
  }

  async folderFiles(libraryId: number, prefix: string | undefined, direct: boolean, user: RequestUser): Promise<HardcoverFolderFilesPage> {
    await this.owned(libraryId, user);
    if (!this.bucket.enabled()) return { files: [], truncated: false };
    return this.matcher.folderFiles(normalizeBucketPrefix(prefix), direct);
  }

  /** Starts filling a new or existing collection of the user with the books of chosen bucket files. */
  async folderCollection(libraryId: number, dto: FolderCollectionDto, user: RequestUser): Promise<HardcoverLibraryJobStatus> {
    await this.owned(libraryId, user);
    if (!this.bucket.enabled()) throw new BadRequestException('Cloud storage is not enabled on this server');
    if (this.jobs.isRunning(libraryId, 'collection')) throw new ConflictException('A collection is already being filled from a folder');
    const folder = await this.matcher.checkFolderKeys(dto.objectKeys);
    const libraryFolder = await this.repo.firstFolder(libraryId);
    if (!libraryFolder) throw new NotFoundException('This library has no folder');

    let collection: { id: number; name: string } | null;
    if (dto.collectionId !== undefined) {
      collection = await this.repo.ownedCollection(dto.collectionId, user.id);
      if (!collection) throw new NotFoundException('That collection is not one of yours');
    } else {
      const name = dto.name?.trim();
      if (!name) throw new BadRequestException('Give the new collection a name, or pick one of your collections');
      const id = await this.repo
        .createCollection(user.id, [name], FOLDER_COLLECTION_ICON, `Books from the bucket folder ${folder || '(whole bucket)'}`)
        .catch(() => {
          throw new ConflictException(`You already have a collection named ${name}. Pick it from your collections instead.`);
        });
      collection = { id, name };
    }
    return this.matcher.fillCollectionFromFolder(
      libraryId,
      libraryFolder.id,
      { collectionId: collection.id, collectionName: collection.name, objectKeys: dto.objectKeys },
      user,
    );
  }

  async autoMatch(libraryId: number, minScore: number | undefined, user: RequestUser): Promise<{ queued: number }> {
    const library = await this.owned(libraryId, user);
    return this.matcher.autoMatch(libraryId, library.bucketPrefix, minScore, user);
  }

  async series(
    libraryId: number,
    page: number,
    size: number,
    q: string | undefined,
    gapsOnly: boolean,
    user: RequestUser,
  ): Promise<HardcoverSeriesPage> {
    await this.owned(libraryId, user);
    return this.progress.series(libraryId, page, size, q, gapsOnly);
  }

  async seriesLinks(
    libraryId: number,
    page: number,
    size: number,
    q: string | undefined,
    filter: HardcoverSeriesLinkFilter,
    user: RequestUser,
  ): Promise<HardcoverSeriesLinkPage> {
    await this.owned(libraryId, user);
    return this.seriesGaps.page(libraryId, page, size, q, filter);
  }

  async seriesCandidates(libraryId: number, seriesId: number, user: RequestUser): Promise<HardcoverSeriesCandidate[]> {
    const library = await this.owned(libraryId, user);
    return this.seriesGaps.candidates(libraryId, seriesId, library.apiToken);
  }

  /** Saves a series' mode or Hardcover series, then syncs so missing volumes are added or removed. */
  async updateSeriesLink(
    libraryId: number,
    seriesId: number,
    dto: UpdateHardcoverSeriesLinkDto,
    user: RequestUser,
  ): Promise<HardcoverLibraryJobStatus> {
    const library = await this.owned(libraryId, user);
    await this.seriesGaps.update(libraryId, seriesId, dto, library.apiToken);
    return this.jobs.status(libraryId, 'sync').state === 'running' ? this.jobs.status(libraryId, 'sync') : this.startSync(libraryId, user);
  }

  async nextToRead(libraryId: number, user: RequestUser): Promise<HardcoverNextBook[]> {
    await this.owned(libraryId, user);
    return this.progress.nextToRead(libraryId);
  }

  async statusSync(libraryId: number, user: RequestUser): Promise<HardcoverStatusSyncState> {
    await this.owned(libraryId, user);
    const settings = await this.hardcoverSettings.getSettings(user.id);
    return {
      permitted: settings.disabledReason !== 'permission_denied',
      connected: settings.tokenConfigured,
      libraryIncluded: settings.effectiveEnabled && !settings.excludedLibraryIds.includes(libraryId),
      selectedOnly: settings.bookSyncMode === 'selected_only',
    };
  }

  /**
   * Turns sending reading status and progress to Hardcover on or off for this library, through
   * BookOrbit's own Hardcover sync. Connecting for the first time uses this library's key and
   * leaves every other library out, so nothing else starts syncing unasked.
   */
  async setStatusSync(libraryId: number, enabled: boolean, user: RequestUser): Promise<HardcoverStatusSyncState> {
    const library = await this.owned(libraryId, user);
    const settings = await this.hardcoverSettings.getSettings(user.id);
    if (settings.disabledReason === 'permission_denied') throw new ForbiddenException('You are not allowed to sync reading status to Hardcover');
    if (enabled && !settings.tokenConfigured) {
      const others = (await this.libraries.findAccessibleLibraryIds(user)).filter((id) => id !== libraryId);
      await this.hardcoverSettings.upsertSettings(user.id, { apiToken: library.apiToken, enabled: true, excludedLibraryIds: others });
    } else if (enabled) {
      await this.hardcoverSettings.upsertSettings(user.id, {
        enabled: true,
        excludedLibraryIds: settings.excludedLibraryIds.filter((id) => id !== libraryId),
      });
    } else if (settings.tokenConfigured) {
      await this.hardcoverSettings.upsertSettings(user.id, { excludedLibraryIds: [...settings.excludedLibraryIds, libraryId] });
    }
    return this.statusSync(libraryId, user);
  }
}
