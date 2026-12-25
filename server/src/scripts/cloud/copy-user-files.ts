import { readCloudStorageConfig } from '../../modules/cloud-storage/cloud-storage.config';
import { appDataKey, contentTypeFor } from '../../modules/cloud-storage/object-keys';
import { S3StorageProvider } from '../../modules/cloud-storage/providers/s3-storage.provider';
import type { StorageProvider } from '../../modules/cloud-storage/providers/storage-provider';

/** App data that belongs to people and the server, not to the library that the switch-over clears. */
const ROOTS = ['users', 'fonts', 'icons'];

/**
 * Copies avatars, fonts and icons from the folder the fork's `main` branch used to the base folder.
 * The originals stay, and files already at the destination are skipped, so it can be run again.
 */
export async function copyUserFiles(
  storage: Pick<StorageProvider, 'list' | 'head' | 'copy'>,
  from: string,
  to: string,
  write: boolean,
): Promise<{ found: number; copied: number }> {
  let found = 0;
  let copied = 0;
  for (const root of ROOTS) {
    const prefix = `${appDataKey(from, root)}/`;
    let token: string | null = null;
    do {
      const page = await storage.list(prefix, token);
      for (const object of page.objects) {
        found += 1;
        const target = appDataKey(to, `${root}/${object.key.slice(prefix.length)}`);
        if (!write || (await storage.head(target))) continue;
        await storage.copy(object.key, target, contentTypeFor(target));
        copied += 1;
      }
      token = page.nextToken;
    } while (token);
  }
  return { found, copied };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const fromIndex = args.indexOf('--from');
  const from = `${(fromIndex >= 0 ? (args[fromIndex + 1] ?? '') : 'bookorbit').replace(/^\/+|\/+$/g, '')}/`;
  const write = args.includes('--copy');
  const config = readCloudStorageConfig(process.env);
  if (from === '/' || from === config.baseFolder) throw new Error('--from must name another folder than the base folder');
  const { found, copied } = await copyUserFiles(new S3StorageProvider(config.s3), from, config.baseFolder, write);
  console.log(
    write
      ? `Found ${found} files under ${from}, copied ${copied} to ${config.baseFolder}`
      : `Found ${found} files under ${from}. Run again with --copy to copy them.`,
  );
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    process.exit(1);
  });
}
