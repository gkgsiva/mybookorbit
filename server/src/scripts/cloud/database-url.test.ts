import { describe, expect, it } from 'vitest';

import { applyDatabaseEnv, applyDatabaseSslModeToEnv, databaseSchema, withDatabaseSslMode, withSearchPath } from './database-url';

describe('withDatabaseSslMode', () => {
  const url = 'postgres://u:p@host.example:5432/db';

  it('leaves the URL alone when no mode is set', () => {
    expect(withDatabaseSslMode(url, undefined)).toBe(url);
    expect(withDatabaseSslMode(url, 'false')).toBe(url);
  });

  it('appends sslmode for Heroku', () => {
    expect(withDatabaseSslMode(url, 'no-verify')).toBe(`${url}?sslmode=no-verify`);
  });

  it('keeps an sslmode already present in the URL', () => {
    const withMode = `${url}?sslmode=require`;
    expect(withDatabaseSslMode(withMode, 'no-verify')).toBe(withMode);
  });

  it('rejects unknown modes', () => {
    expect(() => withDatabaseSslMode(url, 'maybe')).toThrow(/DATABASE_SSL/);
  });

  it('uses no-verify on a Heroku dyno unless DATABASE_SSL says otherwise', () => {
    const onDyno: NodeJS.ProcessEnv = { DATABASE_URL: url, DYNO: 'release.1' };
    applyDatabaseSslModeToEnv(onDyno);
    expect(onDyno.DATABASE_URL).toBe(`${url}?sslmode=no-verify`);

    const disabled: NodeJS.ProcessEnv = { DATABASE_URL: url, DYNO: 'web.1', DATABASE_SSL: 'off' };
    applyDatabaseSslModeToEnv(disabled);
    expect(disabled.DATABASE_URL).toBe(url);

    const local: NodeJS.ProcessEnv = { DATABASE_URL: url };
    applyDatabaseSslModeToEnv(local);
    expect(local.DATABASE_URL).toBe(url);
  });

  it('keeps BookOrbit in its own schema on Heroku and in public elsewhere', () => {
    expect(databaseSchema({ DYNO: 'web.1' })).toBe('bookorbit');
    expect(databaseSchema({})).toBe('public');
    expect(databaseSchema({ DYNO: 'web.1', DATABASE_SCHEMA: 'public' })).toBe('public');
    expect(() => databaseSchema({ DATABASE_SCHEMA: 'Bad-Name' })).toThrow(/DATABASE_SCHEMA/);
  });

  it('puts the schema first on the search path, once', () => {
    const withPath = withSearchPath(url, 'bookorbit');
    expect(new URL(withPath).searchParams.get('options')).toBe('-c search_path=bookorbit,public');
    expect(withSearchPath(withPath, 'bookorbit')).toBe(withPath);
    expect(withSearchPath(url, 'public')).toBe(url);

    const env: NodeJS.ProcessEnv = { DATABASE_URL: url, DYNO: 'release.1' };
    applyDatabaseEnv(env);
    applyDatabaseEnv(env);
    const params = new URL(env.DATABASE_URL!).searchParams;
    expect(params.get('sslmode')).toBe('no-verify');
    expect(params.get('options')).toBe('-c search_path=bookorbit,public');
  });
});
