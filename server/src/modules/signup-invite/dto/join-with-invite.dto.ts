import { IsString, Matches } from 'class-validator';

import { RegisterDto } from '../../auth/dto/register.dto';

export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export class JoinWithInviteDto extends RegisterDto {
  @IsString()
  @Matches(INVITE_TOKEN_PATTERN, { message: 'token is not a valid invite token' })
  token: string;
}
