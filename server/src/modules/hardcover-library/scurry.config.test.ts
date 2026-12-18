import { describe, expect, it } from 'vitest';

import { normalizeScurryUrl } from './scurry.config';

describe('normalizeScurryUrl', () => {
  it('is null when unset or blank', () => {
    expect(normalizeScurryUrl(undefined)).toBeNull();
    expect(normalizeScurryUrl('  ')).toBeNull();
  });

  it('keeps http and https addresses without a trailing slash', () => {
    expect(normalizeScurryUrl(' https://scurry.example.net/ ')).toBe('https://scurry.example.net');
    expect(normalizeScurryUrl('http://192.168.1.20:3000')).toBe('http://192.168.1.20:3000');
    expect(normalizeScurryUrl('https://home.example.net/scurry/')).toBe('https://home.example.net/scurry');
  });

  it('drops a query string and fragment', () => {
    expect(normalizeScurryUrl('https://scurry.example.net/?q=old#top')).toBe('https://scurry.example.net');
  });

  it('rejects other schemes and text that is not a URL', () => {
    expect(normalizeScurryUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeScurryUrl('ftp://scurry.example.net')).toBeNull();
    expect(normalizeScurryUrl('scurry.local:3000/x y')).toBeNull();
  });
});
