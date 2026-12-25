import type { Readable } from 'stream';

export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');

export interface StoredObject {
  key: string;
  size: number;
  etag: string;
  lastModified: Date | null;
}

export interface ByteRange {
  start: number;
  end: number;
}

export interface PresignGetOptions {
  expiresIn: number;
  contentDisposition?: string;
  contentType?: string;
}

export interface ListPage {
  objects: StoredObject[];
  nextToken: string | null;
}

/**
 * Object storage behind BookOrbit's cloud mode. Keys are full keys: the configured prefix is
 * applied by the callers that build them (object-keys.ts), never here.
 */
export interface StorageProvider {
  readonly driver: 's3' | 'filesystem';
  putFile(key: string, localPath: string, contentType: string): Promise<StoredObject>;
  head(key: string): Promise<StoredObject | null>;
  getStream(key: string, range?: ByteRange): Promise<Readable>;
  downloadToFile(key: string, destinationPath: string): Promise<StoredObject>;
  delete(keys: string[]): Promise<void>;
  list(prefix: string, continuationToken?: string | null, maxKeys?: number): Promise<ListPage>;
  /** Makes an empty folder show up in the store. `key` ends in "/"; `delete` takes the same key. */
  createFolder(key: string): Promise<void>;
  copy(fromKey: string, toKey: string, contentType: string): Promise<StoredObject>;
  presignGet(key: string, options: PresignGetOptions): Promise<string | null>;
}
