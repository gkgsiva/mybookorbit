import { ServiceUnavailableException } from '@nestjs/common';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import type { CloudStorageSettings } from './cloud-storage.settings';
import { HelperMailbox } from './helper-mailbox.service';
import { FilesystemStorageProvider } from './providers/filesystem-storage.provider';

describe('HelperMailbox', () => {
  let dir: string;
  let storage: FilesystemStorageProvider;
  let mailbox: HelperMailbox;
  const names = async () => (await storage.list('')).objects.map(({ key }) => key);
  const ring = () => readFile(join(dir, 'bucket/base/downloads/ring'), 'utf8');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mailbox-'));
    storage = new FilesystemStorageProvider(join(dir, 'bucket'));
    const settings = { enabled: true, config: { baseFolder: 'base/', tmpDir: join(dir, 'tmp') } } as CloudStorageSettings;
    mailbox = new HelperMailbox(settings, storage);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('leaves a request and rings, and clears everything about it', async () => {
    await mailbox.send('a', { kind: 'search' });
    const first = await ring();
    expect(await names()).toEqual(['base/downloads/requests/a.json', 'base/downloads/ring']);
    const local = join(dir, 'local');
    await writeFile(local, '{"state":"copied"}');
    await storage.putFile('base/downloads/answers/a.json', local);
    await storage.putFile('base/downloads/files/a', local);

    expect(await mailbox.answer('a')).toEqual({ state: 'copied' });
    expect(await mailbox.answer('b')).toBeNull();
    expect(await mailbox.withFile('a', (path) => readFile(path, 'utf8'))).toBe('{"state":"copied"}');
    await mailbox.clear('a');
    expect(await names()).toEqual(['base/downloads/ring']);
    expect(await ring()).not.toBe(first);
  });

  it('is off without cloud storage', async () => {
    const off = new HelperMailbox({ enabled: false, config: { baseFolder: 'base/' } } as CloudStorageSettings, null);
    expect(off.enabled()).toBe(false);
    await expect(off.answer('a')).rejects.toThrow(ServiceUnavailableException);
  });
});
