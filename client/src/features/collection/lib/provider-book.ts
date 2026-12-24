import { isSameName, isValidSeriesIndex, type Collection, type MetadataCandidate } from '@bookorbit/types'

/** Why a provider result cannot join an author or series collection. */
export type ProviderBookMismatch = 'author' | 'series'

/** The body `POST /books/metadata-only` and `POST /collections/:id/discover-books` take for one book. */
export function providerBookItem(candidate: MetadataCandidate, libraryId: number) {
  const position = candidate.seriesIndex != null ? String(candidate.seriesIndex) : ''
  return {
    libraryId,
    title: candidate.title ?? candidate.displayTitle ?? '',
    authors: candidate.authors ?? [],
    series: candidate.seriesName ? { name: candidate.seriesName, ...(isValidSeriesIndex(position) ? { position } : {}) } : undefined,
    description: candidate.description,
    publishedYear: candidate.publishedYear,
    publisher: candidate.publisher,
    language: candidate.language,
    isbns: [candidate.isbn13, candidate.isbn10].filter((isbn): isbn is string => !!isbn),
    providerIdentifiers: candidate.providerId ? { [candidate.provider]: candidate.providerId } : {},
    coverUrl: candidate.coverUrl,
  }
}

/** The source ids an author or series collection asks for next to the books. */
export function collectionSourceIds(collection: Collection): { authorId?: number; seriesId?: number } {
  if (collection.type === 'author' && collection.authorId !== null) return { authorId: collection.authorId }
  if (collection.type === 'series' && collection.seriesId !== null) return { seriesId: collection.seriesId }
  return {}
}

/** An author or series collection holds only its own source's books; the server refuses the rest. */
export function providerBookMismatch(candidate: MetadataCandidate, type: Collection['type'], sourceName: string): ProviderBookMismatch | null {
  if (type === 'author') return candidate.authors?.some((name) => isSameName(name, sourceName)) ? null : 'author'
  if (type === 'series') return isSameName(candidate.seriesName, sourceName) ? null : 'series'
  return null
}
