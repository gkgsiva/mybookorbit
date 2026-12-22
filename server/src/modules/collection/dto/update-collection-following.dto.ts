import { IsBoolean, ValidateIf } from 'class-validator';

export class UpdateCollectionFollowingDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  followingEnabled?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  autoAddEnabled?: boolean;
}
