import { randomBytes } from 'crypto';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { DeleteObjectsCommand, GetBucketVersioningCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';

import { readCloudStorageConfig } from '../src/modules/cloud-storage/cloud-storage.config';
import { S3StorageProvider } from '../src/modules/cloud-storage/providers/s3-storage.provider';

const TRIAL_ROOT = 'siva/data/trial/';
const { s3, baseFolder } = readCloudStorageConfig(process.env);
const client = new S3Client({
  region: s3.region ?? 'us-east-1',
  endpoint: s3.endpoint,
  forcePathStyle: s3.forcePathStyle,
  credentials: { accessKeyId: s3.accessKeyId!, secretAccessKey: s3.secretAccessKey! },
});

async function keysUnder(prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: s3.bucket, Prefix: prefix, ContinuationToken: token }));
    keys.push(...(page.Contents ?? []).map((object) => object.Key!));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

async function step(name: string, run: () => Promise<string>): Promise<void> {
  try {
    console.log(`PASS ${name}: ${await run()}`);
  } catch (err) {
    const { name: errorName, message } = err as Error;
    console.log(`FAIL ${name}: ${errorName} ${message}`);
    process.exitCode = 1;
  }
}

function assertTrialFolder(): void {
  if (!/^siva\/data\/trial\/run-\d+\/$/.test(baseFolder)) throw new Error(`Refusing to work in ${baseFolder}`);
}

async function check(): Promise<void> {
  const storage = new S3StorageProvider(s3);
  const dir = await mkdtemp(join(tmpdir(), 's3-trial-'));
  const local = join(dir, 'large.bin');
  const bytes = randomBytes(20 * 1024 * 1024);
  await writeFile(local, bytes);
  const key = `${baseFolder}check/Größe & more [1]/large file.bin`;
  await step('list the trial folder', async () => `${(await keysUnder(TRIAL_ROOT)).length} files there before the trial`);
  await step('ask for a file that does not exist', async () => {
    if ((await storage.head(`${baseFolder}missing`)) !== null) throw new Error('found a file that is not there');
    return 'reported as missing';
  });
  await step('upload 20 MB in parts', async () => `${(await storage.putFile(key, local, 'application/octet-stream')).size} bytes stored`);
  await step('download it again', async () => {
    await storage.downloadToFile(key, join(dir, 'back.bin'));
    if (!(await readFile(join(dir, 'back.bin'))).equals(bytes)) throw new Error('the bytes differ');
    return 'identical';
  });
  await step('download through a temporary link', async () => {
    const url = await storage.presignGet(key, {
      expiresIn: 60,
      contentDisposition: 'attachment; filename="x.bin"',
      contentType: 'application/epub+zip',
    });
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (!Buffer.from(await response.arrayBuffer()).equals(bytes)) throw new Error('the bytes differ');
    return `HTTP ${response.status}, identical`;
  });
  await step('copy it inside the bucket', async () => `${(await storage.copy(key, `${key}.copy`, 'application/octet-stream')).size} bytes`);
  await step('see whether the bucket keeps old versions', async () => {
    try {
      return (await client.send(new GetBucketVersioningCommand({ Bucket: s3.bucket }))).Status ?? 'no';
    } catch (err) {
      return `unknown (${(err as Error).name})`;
    }
  });
  await rm(dir, { recursive: true, force: true });
}

async function outside(): Promise<void> {
  const keys = (await keysUnder('siva/data/')).filter((key) => !key.startsWith(TRIAL_ROOT));
  console.log(`INFO files under siva/data/ outside the trial folder: ${keys.length}`);
}

async function clean(): Promise<void> {
  await step('remove the files of the trial', async () => {
    const keys = await keysUnder(baseFolder);
    for (let i = 0; i < keys.length; i += 1000) {
      const Objects = keys.slice(i, i + 1000).map((Key) => ({ Key }));
      const result = await client.send(new DeleteObjectsCommand({ Bucket: s3.bucket, Delete: { Objects, Quiet: true } }));
      if (result.Errors?.length) throw new Error(`${result.Errors.length} files were not removed: ${result.Errors[0].Code}`);
    }
    const left = await keysUnder(baseFolder);
    if (left.length) throw new Error(`${left.length} files left`);
    return `${keys.length} removed, 0 left`;
  });
}

async function main(): Promise<void> {
  assertTrialFolder();
  await outside();
  await (process.argv[2] === 'clean' ? clean() : check());
}

void main();
