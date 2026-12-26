import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { COVER_ASPECT_RATIOS, ICON_VALUE_MAX_LENGTH, type CoverAspectRatio } from '@bookorbit/types';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateCollectionDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  libraryId?: number;

  @IsOptional()
  @IsIn(['custom', 'author', 'series'])
  type?: 'custom' | 'author' | 'series';

  @IsOptional()
  @IsInt()
  @Min(1)
  authorId?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  seriesId?: number;

  /** Names the author or series instead of its id; one that does not exist yet is created. */
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  sourceName?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(ICON_VALUE_MAX_LENGTH)
  icon: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @IsIn(COVER_ASPECT_RATIOS)
  coverAspectRatio?: CoverAspectRatio;

  @IsOptional()
  @IsBoolean()
  syncToKobo?: boolean;
}
