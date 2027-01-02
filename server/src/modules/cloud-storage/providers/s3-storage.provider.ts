import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NotFound,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  type ListObjectsV2CommandOutput,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createReadStream } from 'fs';
import { Readable } from 'stream';

import type { CloudStorageConfig } from '../cloud-storage.config';
import { writeStreamAtomically } from './atomic-write';
import type { ByteRange, FolderPage, ListPage, PresignGetOptions, StorageProvider, StoredObject } from './storage-provider';

const MULTIPART_PART_SIZE = 16 * 1024 * 1024;
const MULTIPART_QUEUE_SIZE = 2;
const DELETE_BATCH = 1000;
// CopyObject's own limit; larger files are streamed through the app.
const MAX_SINGLE_COPY_BYTES = 5 * 1024 ** 3;

function stripQuotes(etag: string | undefined): string {
  return (etag ?? '').replace(/"/g, '');
}

function isNotFound(err: unknown): boolean {
  if (err instanceof NotFound || err instanceof NoSuchKey) return true;
  const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
  return status === 404;
}

function toListPage(res: ListObjectsV2CommandOutput): ListPage {
  return {
    objects: (res.Contents ?? [])
      .filter((o) => o.Key && !o.Key.endsWith('/'))
      .map((o) => ({ key: o.Key!, size: o.Size ?? 0, etag: stripQuotes(o.ETag), lastModified: o.LastModified ?? null })),
    nextToken: res.IsTruncated ? (res.NextContinuationToken ?? null) : null,
  };
}

export class S3StorageProvider implements StorageProvider {
  readonly driver = 's3' as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: CloudStorageConfig['s3'], client?: S3Client, options: Pick<S3ClientConfig, 'maxAttempts' | 'requestHandler'> = {}) {
    if (!config.bucket) throw new Error('S3_BUCKET_NAME is required when STORAGE_DRIVER=s3');
    this.bucket = config.bucket;
    const clientConfig: S3ClientConfig = {
      ...options,
      region: config.region ?? 'us-east-1',
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle,
    };
    // Left unset, the SDK reads AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY or an attached role itself.
    if (config.accessKeyId && config.secretAccessKey) {
      clientConfig.credentials = { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey };
    }
    this.client = client ?? new S3Client(clientConfig);
  }

  async putFile(key: string, localPath: string, contentType: string): Promise<StoredObject> {
    await this.uploadStream(key, createReadStream(localPath), contentType);
    const stored = await this.head(key);
    if (!stored) throw new Error(`Uploaded object ${key} is not visible`);
    return stored;
  }

  private async uploadStream(key: string, body: Readable, contentType: string): Promise<void> {
    const upload = new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: body, ContentType: contentType },
      partSize: MULTIPART_PART_SIZE,
      queueSize: MULTIPART_QUEUE_SIZE,
      leavePartsOnError: false,
    });
    await upload.done();
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { key, size: res.ContentLength ?? 0, etag: stripQuotes(res.ETag), lastModified: res.LastModified ?? null };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async getStream(key: string, range?: ByteRange): Promise<Readable> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: range ? `bytes=${range.start}-${range.end}` : undefined }),
    );
    if (!(res.Body instanceof Readable)) throw new Error(`Object ${key} has no readable body`);
    return res.Body;
  }

  async downloadToFile(key: string, destinationPath: string): Promise<StoredObject> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!(res.Body instanceof Readable)) throw new Error(`Object ${key} has no readable body`);
    await writeStreamAtomically(res.Body, destinationPath);
    return { key, size: res.ContentLength ?? 0, etag: stripQuotes(res.ETag), lastModified: res.LastModified ?? null };
  }

  async delete(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += DELETE_BATCH) {
      const batch = keys.slice(i, i + DELETE_BATCH);
      if (batch.length === 0) continue;
      const res = await this.client.send(
        new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
      );
      const failed = res.Errors?.filter((e) => e.Code !== 'NoSuchKey') ?? [];
      if (failed.length > 0) throw new Error(`S3 refused to delete ${failed.length} objects, first: ${failed[0].Key} ${failed[0].Code}`);
    }
  }

  async list(prefix: string, continuationToken?: string | null, maxKeys = 1000): Promise<ListPage> {
    const res = await this.client.send(
      new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: continuationToken ?? undefined, MaxKeys: maxKeys }),
    );
    return toListPage(res);
  }

  async listFolder(prefix: string, continuationToken?: string | null): Promise<FolderPage> {
    const res = await this.client.send(
      new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, Delimiter: '/', ContinuationToken: continuationToken ?? undefined }),
    );
    return {
      folders: (res.CommonPrefixes ?? []).map((common) => common.Prefix!.slice(prefix.length, -1)).filter(Boolean),
      ...toListPage(res),
    };
  }

  async createFolder(key: string): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: '', ContentLength: 0 }));
  }

  async copy(fromKey: string, toKey: string, contentType: string): Promise<StoredObject> {
    const source = await this.head(fromKey);
    if (!source) throw new Error(`Object ${fromKey} does not exist`);
    if (source.size <= MAX_SINGLE_COPY_BYTES) {
      const CopySource = `${this.bucket}/${fromKey.split('/').map(encodeURIComponent).join('/')}`;
      await this.client.send(new CopyObjectCommand({ Bucket: this.bucket, Key: toKey, CopySource }));
    } else {
      await this.uploadStream(toKey, await this.getStream(fromKey), contentType);
    }
    const stored = await this.head(toKey);
    if (stored?.size !== source.size) throw new Error(`Copied object ${toKey} is not complete`);
    return stored;
  }

  async presignGet(key: string, options: PresignGetOptions): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: options.contentDisposition,
      ResponseContentType: options.contentType,
    });
    return getSignedUrl(this.client, command, { expiresIn: options.expiresIn });
  }
}
