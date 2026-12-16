import { createHash } from 'crypto';
import { createReadStream, type Stats } from 'fs';
import { readdir, stat } from 'fs/promises';
import { join } from 'path';

export interface WalkedFile {
  path: string;
  stats: Stats;
}

export function isTransientName(name: string): boolean {
  return name.includes('.partial-') || name.endsWith('.tmp') || name.startsWith('.~');
}

/** Regular files under root, skipping our own partial downloads. Missing roots yield nothing. */
export async function walkFiles(root: string, onError?: (path: string, err: unknown) => void): Promise<WalkedFile[]> {
  const out: WalkedFile[] = [];
  const visit = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') onError?.(dir, err);
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(full);
      } else if (entry.isFile() && !isTransientName(entry.name)) {
        try {
          out.push({ path: full, stats: await stat(full) });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') onError?.(full, err);
        }
      }
    }
  };
  await visit(root);
  return out;
}

export async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export async function statOrNull(path: string): Promise<Stats | null> {
  try {
    return await stat(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}
