import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { SERIES_INDEX_MAX_LENGTH, SERIES_INDEX_PATTERN, type BucketBookFilter } from '@bookorbit/types';

import { BooksWithoutFileDto } from './book-sources.dto';

const WORK_ID = /^[0-9a-f]{32}$/;
const MAX_ITEMS = 100;
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class BucketBooksDto extends BooksWithoutFileDto {
  @IsOptional()
  @IsIn(['all', 'clear', 'check', 'hidden'])
  show: BucketBookFilter = 'all';
}

export class BucketCreateOptionsDto {
  @IsBoolean()
  allFormats!: boolean;

  @IsBoolean()
  findDetails!: boolean;
}

class BucketBookChoiceDto {
  @Matches(WORK_ID)
  workId!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  bookId?: number;

  @IsOptional()
  @IsBoolean()
  separate?: boolean;
}

export class CreateBucketBooksDto extends BucketCreateOptionsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => BucketBookChoiceDto)
  items!: BucketBookChoiceDto[];
}

export class EditBucketBookDto {
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  title!: string;

  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  authors!: string[];

  @ValidateIf((dto: EditBucketBookDto) => dto.seriesName !== null)
  @IsString()
  @MaxLength(500)
  seriesName!: string | null;

  @ValidateIf((dto: EditBucketBookDto) => dto.seriesIndex !== null)
  @IsString()
  @MaxLength(SERIES_INDEX_MAX_LENGTH)
  @Matches(SERIES_INDEX_PATTERN)
  seriesIndex!: string | null;
}

export class HideBucketBooksDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @Matches(WORK_ID, { each: true })
  workIds!: string[];

  @IsBoolean()
  hidden!: boolean;
}
