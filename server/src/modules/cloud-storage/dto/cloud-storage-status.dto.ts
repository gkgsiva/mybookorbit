export class CloudStorageStatusDto {
  enabled!: boolean;
  driver!: string;
  bucket!: string | null;
  keyPrefix!: string;
  storedFiles!: number;
  storedBytes!: number;
  filesWithoutObject!: number;
  cacheBytes!: number;
  cacheMaxBytes!: number;
  inbox!: Record<string, number>;
}
