import { isExternalMetadataProviderKeySyntax, isKnownMetadataProviderKey, MetadataProviderKey } from '@bookorbit/types';

import { bookMetadata } from '../../db/schema';
import { boundProviderId, type ProviderIdField } from '../../common/utils/provider-id.utils';

const MAX_EXTERNAL_ID_LENGTH = 512;

const FIELD_BY_PROVIDER: Readonly<Record<string, ProviderIdField>> = {
  [MetadataProviderKey.GOOGLE]: 'googleBooksId',
  [MetadataProviderKey.GOODREADS]: 'goodreadsId',
  [MetadataProviderKey.AMAZON]: 'amazonId',
  [MetadataProviderKey.HARDCOVER]: 'hardcoverId',
  [MetadataProviderKey.OPEN_LIBRARY]: 'openLibraryId',
  [MetadataProviderKey.ITUNES]: 'itunesId',
  [MetadataProviderKey.AUDIBLE]: 'audibleId',
  // Audnexus has no ids of its own: it answers with the Audible ASIN.
  [MetadataProviderKey.AUDNEXUS]: 'audibleId',
  [MetadataProviderKey.LIBROFM]: 'librofmId',
  [MetadataProviderKey.KOBO]: 'koboId',
  [MetadataProviderKey.COMICVINE]: 'comicvineId',
  [MetadataProviderKey.RANOBEDB]: 'ranobedbId',
  [MetadataProviderKey.LUBIMYCZYTAC]: 'lubimyczytacId',
  [MetadataProviderKey.ALADIN]: 'aladinId',
};

/** Every `book_metadata` id column, for comparing a retrieved book with the wanted ids. */
export const PROVIDER_ID_COLUMNS = {
  googleBooksId: bookMetadata.googleBooksId,
  goodreadsId: bookMetadata.goodreadsId,
  amazonId: bookMetadata.amazonId,
  hardcoverId: bookMetadata.hardcoverId,
  openLibraryId: bookMetadata.openLibraryId,
  itunesId: bookMetadata.itunesId,
  audibleId: bookMetadata.audibleId,
  librofmId: bookMetadata.librofmId,
  koboId: bookMetadata.koboId,
  comicvineId: bookMetadata.comicvineId,
  ranobedbId: bookMetadata.ranobedbId,
  lubimyczytacId: bookMetadata.lubimyczytacId,
  aladinId: bookMetadata.aladinId,
} as const;

export type ProviderIdColumn = keyof typeof PROVIDER_ID_COLUMNS;

/**
 * The indexed id columns. Only these look books up by id; the others are compared on books already
 * found by title or ISBN, so no lookup has to read a whole library.
 */
export const INDEXED_PROVIDER_ID_COLUMNS = [
  'googleBooksId',
  'goodreadsId',
  'amazonId',
  'hardcoverId',
  'openLibraryId',
  'audibleId',
] as const satisfies readonly ProviderIdColumn[];

export type SplitProviderIdentifiers = {
  /** Ids with a column on `book_metadata`. */
  columns: Partial<Record<ProviderIdColumn, string>>;
  /** Ids of external providers, kept in `book_provider_ids`. */
  external: Record<string, string>;
};

/** Sorts ids into where BookOrbit stores them. An id too long for its place is dropped, not cut. */
export function splitProviderIdentifiers(identifiers: Record<string, unknown> | undefined): SplitProviderIdentifiers {
  const result: SplitProviderIdentifiers = { columns: {}, external: {} };
  for (const [provider, raw] of Object.entries(identifiers ?? {})) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id) continue;
    if (isKnownMetadataProviderKey(provider)) {
      const field = FIELD_BY_PROVIDER[provider] as ProviderIdColumn | undefined;
      if (field && boundProviderId(field, id)) result.columns[field] = id;
    } else if (isExternalMetadataProviderKeySyntax(provider) && id.length <= MAX_EXTERNAL_ID_LENGTH) {
      result.external[provider] = id;
    }
  }
  return result;
}
