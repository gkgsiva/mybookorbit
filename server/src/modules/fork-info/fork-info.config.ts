import { registerAs } from '@nestjs/config';

export interface ForkInfoConfig {
  commit: string | null;
  release: string | null;
  deployedAt: string | null;
}

const value = (raw: string | undefined) => raw?.trim() || null;

/** Heroku's dyno metadata (heroku labs:enable runtime-dyno-metadata) says which commit and release is running. */
export const forkInfoConfig = registerAs('forkInfo', (): ForkInfoConfig => ({
  commit: value(process.env.HEROKU_BUILD_COMMIT) ?? value(process.env.HEROKU_SLUG_COMMIT) ?? value(process.env.SOURCE_VERSION),
  release: value(process.env.HEROKU_RELEASE_VERSION),
  deployedAt: value(process.env.HEROKU_RELEASE_CREATED_AT),
}));
