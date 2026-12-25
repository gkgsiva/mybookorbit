import { randomUUID } from 'crypto';
import { createWriteStream } from 'fs';
import { mkdir, rename, rm } from 'fs/promises';
import { dirname } from 'path';
import type { Readable } from 'stream';
import { pipeline } from 'stream/promises';

/** Writes to a sibling temp file and renames, so a killed dyno never leaves a half-written file at the real path. */
export async function writeStreamAtomically(source: Readable, destinationPath: string): Promise<void> {
  await mkdir(dirname(destinationPath), { recursive: true });
  const partial = `${destinationPath}.partial-${randomUUID()}`;
  try {
    await pipeline(source, createWriteStream(partial));
    await rename(partial, destinationPath);
  } catch (err) {
    await rm(partial, { force: true });
    throw err;
  }
}
