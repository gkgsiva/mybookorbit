import { describe, expect, it } from 'vitest';

import { createPostgresClientConfig } from '../db/postgres-connection-config';
import { switchOverDatabaseUrl } from './switch-over';

describe('switchOverDatabaseUrl', () => {
  const url = 'postgres://u:p@host.example:5432/db';

  it('connects with SSL from a one-off Heroku dyno', () => {
    const config = createPostgresClientConfig(switchOverDatabaseUrl({ DATABASE_URL: url, DYNO: 'run.1' }));
    expect(config.ssl).toMatchObject({ rejectUnauthorized: false });
  });

  it('leaves the URL alone elsewhere', () => {
    expect(switchOverDatabaseUrl({ DATABASE_URL: url })).toBe(url);
  });

  it('needs a database URL', () => {
    expect(() => switchOverDatabaseUrl({})).toThrow('DATABASE_URL is required');
  });
});
