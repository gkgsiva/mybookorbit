import { describe, expect, it, vi } from 'vitest';

import { copyUserFiles } from './copy-user-files';

function storage(existing: string[]) {
  const keys = new Set(existing);
  return {
    keys,
    list: vi.fn((prefix: string) =>
      Promise.resolve({
        objects: [...keys].filter((key) => key.startsWith(prefix)).map((key) => ({ key, size: 1, etag: 'e', lastModified: null })),
        nextToken: null,
      }),
    ),
    head: vi.fn((key: string) => Promise.resolve(keys.has(key) ? { key, size: 1, etag: 'e', lastModified: null } : null)),
    copy: vi.fn((_from: string, key: string) => {
      keys.add(key);
      return Promise.resolve({ key, size: 1, etag: 'e', lastModified: null });
    }),
  };
}

const OLD = ['bookorbit/appdata/users/1/avatar.jpg', 'bookorbit/appdata/fonts/a.ttf', 'bookorbit/appdata/covers/5/ebook/cover.jpg'];

describe('copyUserFiles', () => {
  it('only counts in a preview', async () => {
    const store = storage(OLD);
    expect(await copyUserFiles(store, 'bookorbit/', 'siva/data/', false)).toEqual({ found: 2, copied: 0 });
    expect(store.copy).not.toHaveBeenCalled();
  });

  it('copies what belongs to people and the server, keeps the originals, and can run twice', async () => {
    const store = storage(OLD);
    expect(await copyUserFiles(store, 'bookorbit/', 'siva/data/', true)).toEqual({ found: 2, copied: 2 });
    expect([...store.keys].sort()).toEqual([...OLD, 'siva/data/appdata/fonts/a.ttf', 'siva/data/appdata/users/1/avatar.jpg'].sort());
    expect(await copyUserFiles(store, 'bookorbit/', 'siva/data/', true)).toEqual({ found: 2, copied: 0 });
  });
});
