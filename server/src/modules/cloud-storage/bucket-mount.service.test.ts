import { mkdir, mkdtemp, readdir, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

import { BucketMountService } from './bucket-mount.service';
import type { CloudStorageSettings } from './cloud-storage.settings';
import { FilesystemStorageProvider } from './providers/filesystem-storage.provider';

async function setup(keyPrefix = 'bookorbit/') {
  const store = await mkdtemp(join(tmpdir(), 'mount-store-'));
  const browseRoot = await mkdtemp(join(tmpdir(), 'mount-browse-'));
  for (const dir of ['ircbooks/101', 'ircbooks/102', 'bookorbit/books/1']) await mkdir(join(store, dir), { recursive: true });
  await writeFile(join(store, 'ircbooks/101/Dune.epub'), 'x');
  const settings = { enabled: true, config: { keyPrefix } } as unknown as CloudStorageSettings;
  const service = new BucketMountService(settings, { libraryBrowseRoot: browseRoot } as never, new FilesystemStorageProvider(store));
  return { service, browseRoot };
}

describe('BucketMountService', () => {
  it('maps mirrored folders to bucket prefixes and ignores paths outside the mount', async () => {
    const { service, browseRoot } = await setup();
    expect(service.prefixForPath(join(browseRoot, 's3-bucket'))).toBe('');
    expect(service.prefixForPath(join(browseRoot, 's3-bucket', 'ircbooks'))).toBe('ircbooks/');
    expect(service.prefixForPath(join(browseRoot, 'main'))).toBeNull();
    expect(service.prefixForPath(join(browseRoot, 's3-bucket', '..', 'main'))).toBeNull();
  });

  it("mirrors one level of bucket folders, hiding BookOrbit's own prefix", async () => {
    const { service, browseRoot } = await setup();
    await service.mirror(service.mountRoot);
    expect(await readdir(service.mountRoot)).toEqual(['ircbooks']);

    await service.mirror(join(browseRoot, 's3-bucket', 'ircbooks'));
    expect((await readdir(join(service.mountRoot, 'ircbooks'))).sort()).toEqual(['101', '102']);
  });

  it('does nothing for folders outside the mount', async () => {
    const { service, browseRoot } = await setup();
    await service.mirror(join(browseRoot, 'main'));
    expect(await readdir(browseRoot)).toEqual([]);
  });
});
