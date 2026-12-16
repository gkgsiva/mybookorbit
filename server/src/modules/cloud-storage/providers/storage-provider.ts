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
  /** Names of the folders directly under a prefix ending in "/" (or "" for the bucket root), sorted. */
  listFolders(prefix: string, maxFolders: number): Promise<string[]>;
  presignGet(key: string, options: PresignGetOptions): Promise<string | null>;
}
