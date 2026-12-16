import { describe, expect, it } from 'vitest';

import { withDatabaseSslMode } from './database-url';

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
});
