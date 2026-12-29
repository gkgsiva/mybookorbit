import type { RouteLocationNormalized, RouteLocationRaw } from 'vue-router'
import { useSessionBootstrap } from '@/features/auth/composables/useSessionBootstrap'
import { getCachedBooks, getCachedCollection } from './library-cache'
import { getOfflineBook, listOfflineBooks } from './offline-books'
import { offlineOwner } from './offline-owner'

export const OFFLINE_BOOKS_ROUTE = 'offline-books'
export const OFFLINE_COLLECTION_ROUTE = 'offline-collection'
export const OFFLINE_BOOK_ROUTE = 'offline-book'

const OFFLINE_PAGES: ReadonlySet<unknown> = new Set([OFFLINE_BOOKS_ROUTE, OFFLINE_COLLECTION_ROUTE, OFFLINE_BOOK_ROUTE])
const LIBRARY_PAGES: ReadonlySet<unknown> = new Set(['dashboard', 'library'])
const COLLECTIONS_PAGE = { name: OFFLINE_BOOKS_ROUTE, query: { tab: 'collections' } }

/** Pages that do not need the "Waiting for the server" screen in front of them. */
export function worksWithoutServer(routeName: unknown): boolean {
  return OFFLINE_PAGES.has(routeName) || routeName === 'reader'
}

/**
 * Whether a page can open while the server is out of reach: the offline library, and the reader
 * for a book kept on this device. Everything else waits for the server as before.
 */
export async function isOfflineRoute(to: RouteLocationNormalized): Promise<boolean> {
  if (OFFLINE_PAGES.has(to.name)) return true
  if (to.name !== 'reader') return false
  const fileId = Number(to.params.fileId)
  return Number.isInteger(fileId) && (await getOfflineBook(fileId)) !== null
}

function withoutNetwork(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine
}

/** True for an offline page while the server cannot be reached: the router opens it without a session. */
export async function opensWithoutServer(to: RouteLocationNormalized): Promise<boolean> {
  return (await isOfflineRoute(to)) && (withoutNetwork() || useSessionBootstrap().unreachable.value)
}

/**
 * The offline page that stands in for one that needs the server, when the device has no network.
 * A server that is only slow or restarting keeps the page the user asked for.
 */
export async function offlineStandIn(to: RouteLocationNormalized): Promise<RouteLocationRaw | null> {
  if (!withoutNetwork() || offlineOwner() === null) return null
  if (LIBRARY_PAGES.has(to.name)) return { name: OFFLINE_BOOKS_ROUTE }
  if (to.name === 'collections') return COLLECTIONS_PAGE
  if (to.name === 'collection') {
    const id = Number(to.params.id)
    return (await getCachedCollection(id)) ? { name: OFFLINE_COLLECTION_ROUTE, params: { id } } : COLLECTIONS_PAGE
  }
  if (to.name === 'book-detail') {
    const bookId = Number(to.params.bookId)
    const known = (await getCachedBooks([bookId])).length > 0 || (await listOfflineBooks()).some((book) => book.bookId === bookId)
    return known ? { name: OFFLINE_BOOK_ROUTE, params: { bookId } } : null
  }
  return null
}
