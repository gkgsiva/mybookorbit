import type { MetadataCandidate } from '@bookorbit/types';

/** Shops and providers list a book weeks before or after it comes out. */
const NEW_FOR_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * Providers now and then return an old book that earlier checks did not, such as when one of them
 * was down. Its date tells it from a new one; a book without a date gets the benefit of the doubt.
 */
export function mayBeNewRelease({ publishedDate, publishedYear }: Pick<MetadataCandidate, 'publishedDate' | 'publishedYear'>, now = Date.now()) {
  const oldest = new Date(now - NEW_FOR_DAYS * DAY_MS);
  const published = isFullDate(publishedDate) ? Date.parse(publishedDate) : Number.NaN;
  if (!Number.isNaN(published)) return published >= oldest.getTime();
  const year = publishedYear ?? Number(/^\d{4}/.exec(publishedDate ?? '')?.[0] ?? Number.NaN);
  return Number.isNaN(year) || year >= oldest.getUTCFullYear();
}

export function isFullDate(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(Date.parse(value));
}
