export interface StoredEntry {
  name: string;
  modifiedAt: number;
}

/** The folder shared with BookOrbit. Names are relative to it. */
export interface Store {
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
  upload(name: string, localPath: string): Promise<void>;
  remove(name: string): Promise<void>;
  list(prefix: string): Promise<StoredEntry[]>;
}
