import { mkdtemp, readFile, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

import { FilesystemStorageProvider } from './filesystem-storage.provider';

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'fs-store-'));
  const work = await mkdtemp(join(tmpdir(), 'fs-work-'));
  const source = join(work, 'src.bin');
  await writeFile(source, '0123456789');
  return { store: new FilesystemStorageProvider(root), source, work };
}

describe('FilesystemStorageProvider', () => {
  it('stores, reads ranges, downloads and deletes objects', async () => {
    const { store, source, work } = await setup();
    const stored = await store.putFile('a/b.bin', source);
    expect(stored.size).toBe(10);

    const chunks: Buffer[] = [];
    for await (const chunk of await store.getStream('a/b.bin', { start: 2, end: 4 })) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('234');

    const dest = join(work, 'copy.bin');
    await store.downloadToFile('a/b.bin', dest);
    expect(await readFile(dest, 'utf8')).toBe('0123456789');

    await store.delete(['a/b.bin']);
    expect(await store.head('a/b.bin')).toBeNull();
  });

  it('lists by prefix in pages', async () => {
    const { store, source } = await setup();
    for (const key of ['p/1', 'p/2', 'p/3', 'q/1']) await store.putFile(key, source);
    const first = await store.list('p/', null, 2);
    expect(first.objects.map((o) => o.key)).toEqual(['p/1', 'p/2']);
    const second = await store.list('p/', first.nextToken, 2);
    expect(second.objects.map((o) => o.key)).toEqual(['p/3']);
    expect(second.nextToken).toBeNull();
  });

  it('refuses keys that escape the store', async () => {
    const { store } = await setup();
    await expect(store.head('../outside')).rejects.toThrow(/escapes/);
  });
});
