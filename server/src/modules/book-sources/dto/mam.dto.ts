import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

const MAX_INT = 2_147_483_647;

export class MamSearchDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;
}

export class MamDownloadDto {
  @IsUUID()
  searchId!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  torrentId!: number;

  @IsOptional()
  @IsBoolean()
  useWedge?: boolean;
}

export class MamFileDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  path!: string;
}

export class MamSwitchDto {
  @IsBoolean()
  enabled!: boolean;
}
