import { relative, sep } from 'path';

import { readCloudStorageConfig } from '../../modules/cloud-storage/cloud-storage.config';
import { walkFiles } from '../../modules/cloud-storage/fs-walk';
import { contentTypeFor, inboxPrefix } from '../../modules/cloud-storage/object-keys';
import { S3StorageProvider } from '../../modules/cloud-storage/providers/s3-storage.provider';

const BOOK_EXTENSIONS = new Set([
  'epub',
  'kepub',
  'pdf',
  'mobi',
  'azw',
  'azw3',
  'fb2',
  'cbz',
  'cbr',
  'cb7',
  'djvu',
  'm4b',
  'mp3',
  'm4a',
  'flac',
  'ogg',
  'opus',
]);

interface Options {
  library: number;
  source: string;
  concurrency: number;
  dryRun: boolean;
  triggerUrl: string | null;
  apiKey: string | null;
}

const USAGE = `Usage: pnpm --filter server cloud:push --library <id> --source <folder> [--concurrency 4] [--dry-run]
       [--trigger-url https://your-app.herokuapp.com --api-key <BookOrbit API key>]

Uploads every book file under <folder> to inbox/<id>/ in the bucket (S3_BUCKET_NAME, AWS_* and
S3_KEY_PREFIX from the environment). With --trigger-url, asks the server to import the inbox right
away; otherwise press Scan on the library, or wait for its scheduled scan.`;

function parseArgs(argv: string[]): Options {
  const value = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const library = Number(value('library'));
  const source = value('source');
  if (!Number.isInteger(library) || library <= 0 || !source) {
    console.error(USAGE);
    process.exit(2);
  }
  const trigger = value('trigger-url') ?? null;
  return {
    library,
    source,
    concurrency: Math.max(1, Number(value('concurrency') ?? 4) || 4),
    dryRun: argv.includes('--dry-run'),
    triggerUrl: trigger ? trigger.replace(/\/+$/, '') : null,
    apiKey: value('api-key') ?? process.env.BOOKORBIT_API_KEY ?? null,
  };
}

async function triggerImport(options: Options): Promise<void> {
  if (!options.triggerUrl) return;
  if (!options.apiKey) throw new Error('--trigger-url needs --api-key (or BOOKORBIT_API_KEY)');
  const response = await fetch(`${options.triggerUrl}/api/v1/scanner/libraries/${options.library}/scan`, {
    method: 'POST',
    headers: { 'x-api-key': options.apiKey },
  });
  if (!response.ok) throw new Error(`Import trigger failed: HTTP ${response.status} ${await response.text()}`);
  console.log(`Import started on the server: ${await response.text()}`);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const config = readCloudStorageConfig(process.env);
  const storage = new S3StorageProvider(config.s3);
  const prefix = inboxPrefix(config.keyPrefix, options.library);

  const files = (await walkFiles(options.source)).filter((file) => BOOK_EXTENSIONS.has(file.path.split('.').pop()?.toLowerCase() ?? ''));
  const totalBytes = files.reduce((sum, file) => sum + file.stats.size, 0);
  console.log(`Found ${files.length} book files (${(totalBytes / 1024 ** 3).toFixed(2)} GB) under ${options.source}`);

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const file = files[next++];
      const key = prefix + relative(options.source, file.path).split(sep).join('/');
      try {
        const existing = await storage.head(key);
        if (existing && existing.size === file.stats.size) {
          skipped += 1;
          continue;
        }
        if (!options.dryRun) await storage.putFile(key, file.path, contentTypeFor(file.path));
        uploaded += 1;
      } catch (err) {
        failed += 1;
        console.error(`Failed ${file.path}: ${err instanceof Error ? err.message : String(err)}`);
      }
      const done = uploaded + skipped + failed;
      if (done % 25 === 0 || done === files.length) console.log(`${done}/${files.length} uploaded=${uploaded} skipped=${skipped} failed=${failed}`);
    }
  };
  await Promise.all(Array.from({ length: options.concurrency }, worker));
  console.log(`${options.dryRun ? 'Dry run: would upload' : 'Uploaded'} ${uploaded}, already in inbox ${skipped}, failed ${failed}`);
  if (!options.dryRun && failed === 0) await triggerImport(options);
  if (failed > 0) process.exit(1);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
