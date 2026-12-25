export class CloudStorageStatusDto {
  enabled!: boolean;
  driver!: string;
  bucket!: string | null;
  baseFolder!: string;
  storedFiles!: number;
  storedBytes!: number;
  filesWithoutObject!: number;
  cacheBytes!: number;
  cacheMaxBytes!: number;
  scannedFiles!: Record<string, number>;
}
