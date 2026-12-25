import { describe, expect, it } from 'vitest';

import { hydrationRuleFor } from './hydration-routes';

describe('hydrationRuleFor', () => {
  it('matches Fastify route URLs with the API prefix', () => {
    expect(hydrationRuleFor('get', '/api/v1/epub/:bookId/file/*')).toEqual({ bookParam: 'bookId', fileQuery: 'fileId' });
  });

  it('builds app data folders from params and the signed-in user', () => {
    expect(hydrationRuleFor('GET', '/api/v1/authors/:id/image')?.appDataDir?.({ id: '7' }, 1)).toBe('authors/7');
    expect(hydrationRuleFor('POST', '/api/v1/users/me/avatar')?.appDataDir?.({}, 3)).toBe('users/3');
    expect(hydrationRuleFor('GET', '/api/v1/authors/:id/image')?.appDataDir?.({ id: '../x' }, 1)).toBeNull();
  });

  it('ignores routes that do not read files', () => {
    expect(hydrationRuleFor('GET', '/api/v1/books/:id')).toBeNull();
    expect(hydrationRuleFor('GET', undefined)).toBeNull();
  });
});
