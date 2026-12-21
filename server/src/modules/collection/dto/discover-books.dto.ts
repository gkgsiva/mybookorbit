import { Type } from 'class-transformer';
import { IsArray, IsOptional, ValidateNested } from 'class-validator';

import { CreateMetadataOnlyBookDto } from '../../book/dto/create-metadata-only-book.dto';

export class DiscoverBooksDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateMetadataOnlyBookDto)
  items!: CreateMetadataOnlyBookDto[];

  @IsOptional()
  @Type(() => Number)
  libraryId?: number;
}
