import { COLLECTION_ERROR_CODES, PERSONAL_COLLECTIONS_PER_LIBRARY, PERSONAL_COLLECTION_MAX_BOOKS, type CollectionErrorCode } from '@bookorbit/types'

type Translate = (key: string, values?: Record<string, unknown>) => string

const KNOWN_CODES: ReadonlySet<unknown> = new Set(Object.values(COLLECTION_ERROR_CODES))

export class CollectionRequestError extends Error {
  constructor(
    message: string,
    readonly errorCode: CollectionErrorCode | null,
  ) {
    super(message)
    this.name = 'CollectionRequestError'
  }
}

export async function collectionRequestError(response: Response, message: string): Promise<CollectionRequestError> {
  const body = (await response.json().catch(() => null)) as { errorCode?: unknown } | null
  return new CollectionRequestError(message, KNOWN_CODES.has(body?.errorCode) ? (body!.errorCode as CollectionErrorCode) : null)
}

/** Says which rule of a personal collection refused the request, or `fallback` for any other failure. */
export function collectionErrorMessage(error: unknown, fallback: string, t: Translate): string {
  switch (error instanceof CollectionRequestError ? error.errorCode : null) {
    case COLLECTION_ERROR_CODES.collectionLimit:
      return t('collection.personal.collectionLimit', { limit: PERSONAL_COLLECTIONS_PER_LIBRARY })
    case COLLECTION_ERROR_CODES.bookLimit:
      return t('collection.personal.bookLimit', { limit: PERSONAL_COLLECTION_MAX_BOOKS })
    case COLLECTION_ERROR_CODES.booksWithoutFiles:
      return t('collection.personal.booksWithoutFiles')
    default:
      return fallback
  }
}
