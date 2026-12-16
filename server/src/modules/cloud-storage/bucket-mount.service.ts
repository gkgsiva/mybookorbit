import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { mkdir } from 'fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'path';

import { storageConfig } from '../../config/config';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { isOwnKey, sanitizeKeySegment } from './object-keys';
import { CloudStorageSettings } from './cloud-storage.settings';
import { STORAGE_PROVIDER, type StorageProvider } from './providers/storage-provider';

export const BUCKET_MOUNT_DIR = 's3-bucket';
const MAX_FOLDERS_PER_LEVEL = 1000;
const MIRROR_TTL_MS = 5 * 60_000;

/**
 * Shows the bucket's folders inside the library folder picker. In cloud mode the picker browses the
 * dyno's disk, so this keeps empty directories under <browse root>/s3-bucket/ that mirror the
 * bucket's folder tree, one level at a time as the picker opens them. A library whose folder is in
 * there imports its books from that bucket folder on Scan (see CloudInboxSyncService).
 */
@Injectable()
export class BucketMountService {
  private readonly logger = new Logger(BucketMountService.name);
  private readonly mirroredAt = new Map<string, number>();
  readonly mountRoot: string;

  constructor(
    private readonly settings: CloudStorageSettings,
    @Inject(storageConfig.KEY) paths: ConfigType<typeof storageConfig>,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider | null,
  ) {
    this.mountRoot = join(resolve(paths.libraryBrowseRoot), BUCKET_MOUNT_DIR);
  }

  /** The bucket prefix ("" for the bucket root, else ending in "/") that a mirrored folder stands for. */
  prefixForPath(absPath: string): string | null {
    const rel = relative(this.mountRoot, resolve(absPath));
    if (rel === '') return '';
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
    return `${rel.split(sep).join('/')}/`;
  }

  /** Creates the subfolders of a mirrored folder, so the picker can list them. No-op outside the mount. */
  async mirror(absDir: string): Promise<void> {
    const provider = this.settings.enabled ? this.storage : null;
    const prefix = this.prefixForPath(absDir);
    if (!provider || prefix === null) return;
    const dir = resolve(absDir);
    const last = this.mirroredAt.get(dir);
    if (last && Date.now() - last < MIRROR_TTL_MS) return;

    const event = 'cloud_storage.bucket_mirror';
    const startedAt = Date.now();
    try {
      const folders = await provider.listFolders(prefix, MAX_FOLDERS_PER_LEVEL);
      const keyPrefix = this.settings.config.keyPrefix;
      const visible = folders.filter(
        (name) => sanitizeKeySegment(name) === name && !isOwnKey(keyPrefix, `${prefix}${name}/`) && !keyPrefix.startsWith(`${prefix}${name}/`),
      );
      await mkdir(dir, { recursive: true });
      for (const name of visible) await mkdir(join(dir, name), { recursive: true });
      this.mirroredAt.set(dir, Date.now());
      this.logger.debug(
        `[${event}] [end] prefix="${sanitizeLogValue(prefix)}" durationMs=${Date.now() - startedAt} folderCount=${visible.length} truncated=${folders.length >= MAX_FOLDERS_PER_LEVEL} - bucket folders mirrored`,
      );
    } catch (err) {
      this.logger.warn(
        `[${event}] [fail] prefix="${sanitizeLogValue(prefix)}" durationMs=${Date.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - mirroring bucket folders failed`,
      );
    }
  }
}
