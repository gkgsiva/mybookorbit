import type { BookCard, Collection } from '@bookorbit/types'
import { createIdb } from './idb'
import { offlineOwner, ownedKey, ownerPrefix } from './offline-owner'

/** What a collection shows without a connection. Its books are held once each, however many collections list them. */
export type CachedCollection = Pick<Collection, 'id' | 'name' | 'icon' | 'type' | 'description' | 'displayOrder'> & {
  bookIds: number[]
  /** More than `bookIds` holds when the collection is larger than the device copy allows. */
  totalBooks: number
  cachedAt: string
}

export type CachedBook = Pick<
  BookCard,
  | 'id'
  | 'title'
  | 'subtitle'
  | 'authors'
  | 'seriesName'
  | 'seriesIndex'
  | 'publishedYear'
  | 'publisher'
  | 'pageCount'
  | 'language'
  | 'genres'
  | 'readingProgress'
  | 'files'
  | 'hasCover'
  | 'coverVersion'
>

export interface CachedThumbnail {
  bookId: number
  version: string
  image: Blob
}

type LibraryStore = 'collections' | 'books' | 'thumbnails' | 'state'

/** Kept apart from the kept books, which stay readable even if this copy is rebuilt or dropped. */
const db = createIdb<LibraryStore>('bookorbit-offline-library', ['collections', 'books', 'thumbnails', 'state'])

export function toCachedBook(card: BookCard): CachedBook {
  return {
    id: card.id,
    title: card.title,
    subtitle: card.subtitle,
    authors: card.authors,
    seriesName: card.seriesName,
    seriesIndex: card.seriesIndex,
    publishedYear: card.publishedYear,
    publisher: card.publisher,
    pageCount: card.pageCount,
    language: card.language,
    genres: card.genres,
    readingProgress: card.readingProgress,
    files: card.files,
    hasCover: card.hasCover,
    coverVersion: card.coverVersion,
  }
}

function idsFromKeys(keys: readonly (number | string)[], owner: number): number[] {
  const start = ownerPrefix(owner).length
  return keys.map((key) => Number(String(key).slice(start)))
}

export async function listCachedCollections(): Promise<CachedCollection[]> {
  const owner = offlineOwner()
  if (owner === null) return []
  const collections = await db.getAll<CachedCollection>('collections', ownerPrefix(owner)).catch(() => [])
  return collections.sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name))
}

export async function getCachedCollection(id: number): Promise<CachedCollection | null> {
  const owner = offlineOwner()
  if (owner === null) return null
  return (await db.get<CachedCollection>('collections', ownedKey(owner, id)).catch(() => undefined)) ?? null
}

export async function getCachedBooks(ids: readonly number[]): Promise<CachedBook[]> {
  const owner = offlineOwner()
  if (owner === null || ids.length === 0) return []
  return db
    .getMany<CachedBook>(
      'books',
      ids.map((id) => ownedKey(owner, id)),
    )
    .catch(() => [])
}

export async function getCachedThumbnails(ids: readonly number[]): Promise<CachedThumbnail[]> {
  const owner = offlineOwner()
  if (owner === null || ids.length === 0) return []
  return db
    .getMany<CachedThumbnail>(
      'thumbnails',
      ids.map((id) => ownedKey(owner, id)),
    )
    .catch(() => [])
}

export async function putCachedBooks(owner: number, books: readonly CachedBook[]): Promise<void> {
  await db.putMany(
    'books',
    books.map((book) => [ownedKey(owner, book.id), book] as const),
  )
}

export async function putCachedCollection(owner: number, collection: CachedCollection): Promise<void> {
  await db.put('collections', ownedKey(owner, collection.id), collection)
}

export async function putCachedThumbnail(owner: number, thumbnail: CachedThumbnail): Promise<void> {
  await db.put('thumbnails', ownedKey(owner, thumbnail.bookId), thumbnail)
}

/** Drops collections that are gone, and the books and covers no remaining collection lists. */
export async function pruneLibraryCache(owner: number, collectionIds: ReadonlySet<number>): Promise<void> {
  const prefix = ownerPrefix(owner)
  const collections = await db.getAll<CachedCollection>('collections', prefix)
  const gone = collections.filter((collection) => !collectionIds.has(collection.id))
  await db.deleteMany(
    'collections',
    gone.map((collection) => ownedKey(owner, collection.id)),
  )
  const listed = new Set(collections.filter((collection) => collectionIds.has(collection.id)).flatMap((collection) => collection.bookIds))
  for (const store of ['books', 'thumbnails'] as const) {
    const ids = idsFromKeys(await db.getAllKeys(store, prefix), owner)
    await db.deleteMany(
      store,
      ids.filter((id) => !listed.has(id)).map((id) => ownedKey(owner, id)),
    )
  }
}

export async function getLibraryCachedAt(): Promise<string | null> {
  const owner = offlineOwner()
  if (owner === null) return null
  return (await db.get<string>('state', ownedKey(owner, 0)).catch(() => undefined)) ?? null
}

export async function setLibraryCachedAt(owner: number, cachedAt: string): Promise<void> {
  await db.put('state', ownedKey(owner, 0), cachedAt)
}
