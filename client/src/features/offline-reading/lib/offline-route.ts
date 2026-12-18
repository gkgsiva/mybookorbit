import type { RouteLocationNormalized } from 'vue-router'
import { useSessionBootstrap } from '@/features/auth/composables/useSessionBootstrap'
import { getOfflineBook } from './offline-books'

export const OFFLINE_BOOKS_ROUTE = 'offline-books'

/**
 * Whether a page can open while the server is out of reach: the offline books list, and the reader
 * for a book kept on this device. Everything else waits for the server as before.
 */
export async function isOfflineRoute(to: RouteLocationNormalized): Promise<boolean> {
  if (to.name === OFFLINE_BOOKS_ROUTE) return true
  if (to.name !== 'reader') return false
  const fileId = Number(to.params.fileId)
  return Number.isInteger(fileId) && (await getOfflineBook(fileId)) !== null
}

/** True for an offline page while the server cannot be reached: the router opens it without a session. */
export async function opensWithoutServer(to: RouteLocationNormalized): Promise<boolean> {
  return (await isOfflineRoute(to)) && useSessionBootstrap().unreachable.value
}
