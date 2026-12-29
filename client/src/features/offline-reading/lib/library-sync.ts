import type { BookCard, Collection } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { api } from '@/lib/api'
import {
  getCachedBooks,
  getCachedThumbnails,
  listCachedCollections,
  pruneLibraryCache,
  putCachedBooks,
  putCachedCollection,
  putCachedThumbnail,
  setLibraryCachedAt,
  toCachedBook,
} from './library-cache'
import { offlineOwner } from './offline-owner'

const PAGE_SIZE = 100
export const MAX_BOOKS_PER_COLLECTION = 5_000
/** At roughly 20 KB each this stays under 60 MB, which leaves a phone's allowance to the books themselves. */
const MAX_THUMBNAILS = 3_000
const THUMBNAIL_WORKERS = 3
const THUMBNAIL_CHUNK = 60

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await api(url, { signal })
  if (!res.ok) throw new Error(i18n.global.t('offlineReading.errors.bookList', { status: res.status }))
  return (await res.json()) as T
}

async function cacheCollection(owner: number, collection: Collection, signal: AbortSignal): Promise<void> {
  const bookIds = new Set<number>()
  let totalBooks = 0
  for (let page = 0; page * PAGE_SIZE < MAX_BOOKS_PER_COLLECTION; page++) {
    const data = await getJson<{ items: BookCard[]; total: number }>(
      `/api/v1/collections/${collection.id}/books?page=${page}&size=${PAGE_SIZE}`,
      signal,
    )
    signal.throwIfAborted()
    await putCachedBooks(owner, data.items.map(toCachedBook))
    for (const card of data.items) bookIds.add(card.id)
    totalBooks = data.total
    if (data.items.length < PAGE_SIZE || (page + 1) * PAGE_SIZE >= data.total) break
  }
  signal.throwIfAborted()
  await putCachedCollection(owner, {
    id: collection.id,
    name: collection.name,
    icon: collection.icon,
    type: collection.type,
    description: collection.description,
    displayOrder: collection.displayOrder,
    bookIds: [...bookIds],
    totalBooks,
    cachedAt: new Date().toISOString(),
  })
}

/** Fetches covers that are missing or out of date. Ends quietly when the server has had enough; the next run goes on from there. */
async function cacheThumbnails(owner: number, bookIds: readonly number[], signal: AbortSignal): Promise<void> {
  for (let start = 0; start < bookIds.length; start += THUMBNAIL_CHUNK) {
    const chunk = bookIds.slice(start, start + THUMBNAIL_CHUNK)
    const versions = new Map((await getCachedThumbnails(chunk)).map((thumbnail) => [thumbnail.bookId, thumbnail.version]))
    const wanted = (await getCachedBooks(chunk)).filter((book) => book.hasCover && versions.get(book.id) !== book.coverVersion)
    let refused = false
    const worker = async () => {
      for (let book = wanted.shift(); book && !refused; book = wanted.shift()) {
        const res = await api(`/api/v1/books/${book.id}/thumbnail`, { signal })
        if (res.status === 429 || res.status >= 500) refused = true
        if (!res.ok) continue
        const image = await res.blob()
        signal.throwIfAborted()
        await putCachedThumbnail(owner, { bookId: book.id, version: book.coverVersion, image })
      }
    }
    await Promise.all(Array.from({ length: THUMBNAIL_WORKERS }, worker))
    if (refused) return
  }
}

/** Copies every collection the user can open, with its book list and covers, to this device. */
export async function cacheLibrary(signal: AbortSignal): Promise<void> {
  const owner = offlineOwner()
  if (owner === null) return
  const collections = await getJson<Collection[]>('/api/v1/collections', signal)
  for (const collection of collections) await cacheCollection(owner, collection, signal)
  signal.throwIfAborted()
  await pruneLibraryCache(owner, new Set(collections.map((collection) => collection.id)))
  await setLibraryCachedAt(owner, new Date().toISOString())
  const bookIds = new Set((await listCachedCollections()).flatMap((collection) => collection.bookIds))
  await cacheThumbnails(owner, [...bookIds].slice(0, MAX_THUMBNAILS), signal)
}

/** Copies one collection, for the one the user is looking at. */
export async function cacheOneCollection(id: number, signal: AbortSignal): Promise<void> {
  const owner = offlineOwner()
  if (owner === null) return
  const collection = await getJson<Collection>(`/api/v1/collections/${id}`, signal)
  await cacheCollection(owner, collection, signal)
}
