import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

class MetadataOnlySeriesDto {
  @IsString()
  @MaxLength(500)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  position?: string;
}

export class CreateMetadataOnlyBookDto {
  @IsInt()
  @Min(1)
  libraryId!: number;

  @IsString()
  @MaxLength(1000)
  title!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(1000, { each: true })
  alternateTitles?: string[];

  @IsArray()
  @IsString({ each: true })
  authors!: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => MetadataOnlySeriesDto)
  series?: MetadataOnlySeriesDto;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  publishedDate?: string;

  @IsOptional()
  @IsInt()
  publishedYear?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  publisher?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  language?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  isbns?: string[];

  @IsOptional()
  providerIdentifiers?: Record<string, string>;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  coverUrl?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  confirmedBookId?: number;

  @IsOptional()
  @IsBoolean()
  confirmAmbiguous?: boolean;

  /** The reader chose to add this as its own book, whatever similar titles the library has. A confirmed match is still reused. */
  @IsOptional()
  @IsBoolean()
  separateBook?: boolean;
}
