import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';

import { cloudStorageConfig } from './cloud-storage.config';

/** Read-only view of cloud mode for upstream modules: inject it with @Optional() and check `enabled`. */
@Injectable()
export class CloudStorageSettings {
  constructor(@Inject(cloudStorageConfig.KEY) readonly config: ConfigType<typeof cloudStorageConfig>) {}

  get enabled(): boolean {
    return this.config.driver !== 'disabled';
  }
}
