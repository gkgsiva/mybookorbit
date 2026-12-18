import { registerAs } from '@nestjs/config';

export interface ScurryConfig {
  url: string | null;
}

/** The scurry address as an http(s) URL without a trailing slash, or null when unset or not a web address. */
export function normalizeScurryUrl(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/+$/, '');
}

/**
 * Fork feature: a link from books to download to a scurry instance (MyAnonamouse search that sends
 * torrents to qBittorrent). Only the browser opens it, so the address can be private to the home network.
 */
export const scurryConfig = registerAs('scurry', (): ScurryConfig => ({ url: normalizeScurryUrl(process.env.SCURRY_URL) }));
