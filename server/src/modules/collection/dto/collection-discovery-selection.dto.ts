import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, IsOptional, Min, ValidateNested } from 'class-validator';

class CollectionDiscoveryConfirmationDto {
  @IsInt()
  @Min(1)
  discoveryId!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  bookId?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  separateFromBookIds?: number[];
}

export class CollectionDiscoverySelectionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  discoveryIds!: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CollectionDiscoveryConfirmationDto)
  confirmations?: CollectionDiscoveryConfirmationDto[];
}
