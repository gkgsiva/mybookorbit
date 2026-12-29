import { registerDecorator, IsString, Matches, MaxLength } from 'class-validator';

import { isPushEndpoint } from '../push-endpoint';

function IsPushEndpoint() {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isPushEndpoint',
      target: target.constructor,
      propertyName,
      validator: { validate: isPushEndpoint, defaultMessage: () => 'endpoint must be the address of a known push service' },
    });
}

export class PushEndpointDto {
  @IsString()
  @MaxLength(2048)
  @IsPushEndpoint()
  endpoint: string;
}

export class PushSubscriptionDto extends PushEndpointDto {
  /** An uncompressed P-256 point. */
  @Matches(/^[A-Za-z0-9_-]{87}=?$/)
  p256dh: string;

  /** 16 random bytes. */
  @Matches(/^[A-Za-z0-9_-]{22}(?:==)?$/)
  auth: string;
}
