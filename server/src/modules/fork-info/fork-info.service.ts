import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';

import type { ForkInfoResponse } from '@bookorbit/types';

import { FORK_CHANGELOG as changelog } from './fork-changelog';
import { forkInfoConfig } from './fork-info.config';

@Injectable()
export class ForkInfoService {
  constructor(@Inject(forkInfoConfig.KEY) private readonly cfg: ConfigType<typeof forkInfoConfig>) {}

  info(): ForkInfoResponse {
    return {
      forkVersion: changelog.releases[0]?.version ?? 'unknown',
      base: changelog.base,
      repository: changelog.repository,
      deployment: { commit: this.cfg.commit, release: this.cfg.release, deployedAt: this.cfg.deployedAt },
      releases: changelog.releases,
    };
  }
}
