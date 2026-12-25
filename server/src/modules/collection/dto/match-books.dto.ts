import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, Min, ValidateNested } from 'class-validator';

import { CreateMetadataOnlyBookDto } from '../../book/dto/create-metadata-only-book.dto';

export class MatchBooksDto {
  @IsInt()
  @Min(1)
  libraryId!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateMetadataOnlyBookDto)
  items!: CreateMetadataOnlyBookDto[];
}
