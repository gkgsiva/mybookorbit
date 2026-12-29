import { createIdb, type IdbKey } from './idb'

/** `blobs` is keyed by file id; `books` and `progress` belong to one user and use `ownedKey`. */
export type OfflineKey = IdbKey

export type OfflineStoreName = 'books' | 'blobs' | 'progress'

/**
 * The device-side store for books kept offline: the book list, the book files themselves, and
 * reading positions saved while the server could not be reached. IndexedDB holds large blobs and
 * survives restarts, unlike localStorage.
 */
const db = createIdb<OfflineStoreName>('bookorbit-offline', ['books', 'blobs', 'progress'])

export function offlineGet<T>(store: OfflineStoreName, key: OfflineKey): Promise<T | undefined> {
  return db.get<T>(store, key)
}

export function offlineGetAll<T>(store: OfflineStoreName, prefix?: string): Promise<T[]> {
  return db.getAll<T>(store, prefix)
}

export function offlineGetAllKeys(store: OfflineStoreName, prefix?: string): Promise<OfflineKey[]> {
  return db.getAllKeys(store, prefix)
}

export function offlinePut<T>(store: OfflineStoreName, key: OfflineKey, value: T): Promise<void> {
  return db.put(store, key, value)
}

export function offlineDelete(store: OfflineStoreName, key: OfflineKey): Promise<void> {
  return db.deleteMany(store, [key])
}
