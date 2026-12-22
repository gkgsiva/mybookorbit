import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, Min, ValidateIf, ValidateNested } from 'class-validator';

import { CreateMetadataOnlyBookDto } from '../../book/dto/create-metadata-only-book.dto';

export class DiscoverBooksDto {
  @ValidateIf((dto: DiscoverBooksDto) => dto.bookIds == null)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateMetadataOnlyBookDto)
  items?: CreateMetadataOnlyBookDto[];

  @ValidateIf((dto: DiscoverBooksDto) => dto.items == null)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  bookIds?: number[];

  @IsOptional()
  @Type(() => Number)
  libraryId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  authorId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  seriesId?: number;
}
