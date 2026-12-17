import { describe, expect, it } from 'vitest';

import { FORK_CHANGELOG as changelog } from './fork-changelog';
import { ForkInfoService } from './fork-info.service';

describe('ForkInfoService', () => {
  it('reports the newest fork release, the base version and the deployment', () => {
    const service = new ForkInfoService({ commit: 'abc1234', release: 'v42', deployedAt: '2026-12-17T18:00:00Z' });
    const info = service.info();
    expect(info.forkVersion).toBe(changelog.releases[0]!.version);
    expect(info.base.version).toMatch(/^v\d+\.\d+\.\d+$/);
    expect(info.deployment).toEqual({ commit: 'abc1234', release: 'v42', deployedAt: '2026-12-17T18:00:00Z' });
  });

  it('keeps releases newest first with unique versions', () => {
    const versions = changelog.releases.map((r) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
    const sorted = [...versions].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    expect(versions).toEqual(sorted);
  });
});
