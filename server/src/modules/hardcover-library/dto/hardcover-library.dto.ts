import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import type {
  CreateHardcoverLibraryPayload,
  HardcoverAutoMatchPayload,
  HardcoverFolderCollectionPayload,
  HardcoverLibraryInclude,
  HardcoverMatchRequest,
  HardcoverStatusSyncPayload,
  HardcoverUnmatchRequest,
  IrcDownloadPayload,
  IrcSearchPayload,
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
  @IsOptional() @IsBoolean() autoSync?: boolean;
  @IsOptional() @IsBoolean() autoMatch?: boolean;
  @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @IsString() @IsNotEmpty() @MaxLength(2048) apiToken!: string;
  @IsOptional() @IsString() @MaxLength(1024) bucketPrefix?: string;
  @IsOptional() @ValidateNested() @Type(() => HardcoverLibraryIncludeDto) include?: HardcoverLibraryIncludeDto;
}

export class UpdateHardcoverLibraryDto implements UpdateHardcoverLibraryPayload {
  @IsOptional() @IsBoolean() autoSync?: boolean;
  @IsOptional() @IsBoolean() autoMatch?: boolean;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(2048) apiToken?: string;
  @IsOptional() @IsString() @MaxLength(1024) bucketPrefix?: string;
  @IsOptional() @ValidateNested() @Type(() => HardcoverLibraryIncludeDto) include?: HardcoverLibraryIncludeDto;
}

export class HardcoverMatchDto implements HardcoverMatchRequest {
  @IsInt() @Min(1) bookId!: number;
  @IsString() @IsNotEmpty() @MaxLength(1024) objectKey!: string;
  @IsOptional() @IsBoolean() replace?: boolean;
}

export class HardcoverUnmatchDto implements HardcoverUnmatchRequest {
  @IsInt() @Min(1) bookId!: number;
}

export class FolderCollectionDto implements HardcoverFolderCollectionPayload {
  @IsOptional() @IsString() @MaxLength(255) name?: string;
  @IsOptional() @IsInt() @Min(1) collectionId?: number;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2000)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(1024, { each: true })
  objectKeys!: string[];
}

export class HardcoverAutoMatchDto implements HardcoverAutoMatchPayload {
  @IsOptional() @IsInt() @Min(50) @Max(100) minScore?: number;
}

export class HardcoverStatusSyncDto implements HardcoverStatusSyncPayload {
  @IsBoolean() enabled!: boolean;
}

export class IrcSearchDto implements IrcSearchPayload {
  @IsOptional() @IsString() @MaxLength(200) query?: string;
}

export class IrcDownloadDto implements IrcDownloadPayload {
  @IsString() @IsNotEmpty() @MaxLength(64) searchJobId!: string;
  @IsInt() @Min(0) index!: number;
}
