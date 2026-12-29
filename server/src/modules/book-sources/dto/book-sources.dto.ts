import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

const MAX_KEY_LENGTH = 1024;

export class BrowseBucketDto {
  /** "" for the top of the bucket, else a folder ending in a slash. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_KEY_LENGTH)
  @Matches(/^$|\/$/, { message: 'prefix must end in a slash' })
  prefix?: string;
}

export class SearchBucketDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  q!: string;
}

export class CopyBucketFileDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_KEY_LENGTH)
  key!: string;
}

export class BooksWithoutFileDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  size = 25;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(200)
  q?: string;
}

export class IrcSearchDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;
}

export class IrcDownloadDto {
  @IsUUID()
  searchJobId!: string;

  @IsInt()
  @Min(0)
  index!: number;
}

export class AutoMatchDto {
  @IsBoolean()
  enabled!: boolean;
}
