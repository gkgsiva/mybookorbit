import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';

import type {
  CreateHardcoverLibraryPayload,
  HardcoverAutoMatchPayload,
  HardcoverLibraryInclude,
  HardcoverMatchRequest,
  UpdateHardcoverLibraryPayload,
} from '@bookorbit/types';

export class HardcoverLibraryIncludeDto implements Partial<HardcoverLibraryInclude> {
  @IsOptional() @IsBoolean() lists?: boolean;
  @IsOptional() @IsBoolean() wantToRead?: boolean;
  @IsOptional() @IsBoolean() followedSeries?: boolean;
  @IsOptional() @IsBoolean() readSeries?: boolean;
  @IsOptional() @IsBoolean() allShelves?: boolean;
}

export class CreateHardcoverLibraryDto implements CreateHardcoverLibraryPayload {
  @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @IsString() @IsNotEmpty() @MaxLength(2048) apiToken!: string;
  @IsOptional() @IsString() @MaxLength(1024) bucketPrefix?: string;
  @IsOptional() @ValidateNested() @Type(() => HardcoverLibraryIncludeDto) include?: HardcoverLibraryIncludeDto;
}

export class UpdateHardcoverLibraryDto implements UpdateHardcoverLibraryPayload {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(2048) apiToken?: string;
  @IsOptional() @IsString() @MaxLength(1024) bucketPrefix?: string;
  @IsOptional() @ValidateNested() @Type(() => HardcoverLibraryIncludeDto) include?: HardcoverLibraryIncludeDto;
}

export class HardcoverMatchDto implements HardcoverMatchRequest {
  @IsInt() @Min(1) bookId!: number;
  @IsString() @IsNotEmpty() @MaxLength(1024) objectKey!: string;
}

export class HardcoverAutoMatchDto implements HardcoverAutoMatchPayload {
  @IsOptional() @IsInt() @Min(50) @Max(100) minScore?: number;
}
