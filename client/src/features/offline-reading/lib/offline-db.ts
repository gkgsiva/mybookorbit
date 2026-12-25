import { i18n } from '@/i18n'

/**
 * The device-side store for books kept offline: the book list, the book files themselves, and
 * reading positions saved while the server could not be reached. IndexedDB holds large blobs and
 * survives restarts, unlike localStorage.
 */
const DB_NAME = 'bookorbit-offline'
const DB_VERSION = 1

/** `blobs` is keyed by file id; `books` and `progress` belong to one user and use `ownedKey`. */
export type OfflineKey = number | string

export type OfflineStoreName = 'books' | 'blobs' | 'progress'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error(i18n.global.t('offlineReading.errors.unsupportedBrowser')))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      for (const name of ['books', 'blobs', 'progress'] as const) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error(i18n.global.t('offlineReading.errors.openStore')))
  })
  dbPromise.catch(() => {
    dbPromise = null
  })
  return dbPromise
}

function run<T>(store: OfflineStoreName, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode)
        const request = work(tx.objectStore(store))
        tx.oncomplete = () => resolve(request.result)
        tx.onerror = () => reject(tx.error ?? request.error ?? new Error(i18n.global.t('offlineReading.errors.store')))
        tx.onabort = () => reject(tx.error ?? new Error(i18n.global.t('offlineReading.errors.store')))
      }),
  )
}

function prefixRange(prefix: string | undefined): IDBKeyRange | undefined {
  return prefix === undefined ? undefined : IDBKeyRange.bound(prefix, `${prefix}\uffff`)
}

export function offlineGet<T>(store: OfflineStoreName, key: OfflineKey): Promise<T | undefined> {
  return run<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>)
}

export function offlineGetAll<T>(store: OfflineStoreName, prefix?: string): Promise<T[]> {
  return run<T[]>(store, 'readonly', (s) => s.getAll(prefixRange(prefix)) as IDBRequest<T[]>)
}

export function offlineGetAllKeys(store: OfflineStoreName, prefix?: string): Promise<OfflineKey[]> {
  return run<OfflineKey[]>(store, 'readonly', (s) => s.getAllKeys(prefixRange(prefix)) as IDBRequest<OfflineKey[]>)
}

export function offlinePut<T>(store: OfflineStoreName, key: OfflineKey, value: T): Promise<void> {
  return run(store, 'readwrite', (s) => s.put(value, key)).then(() => undefined)
}

export function offlineDelete(store: OfflineStoreName, key: OfflineKey): Promise<void> {
  return run(store, 'readwrite', (s) => s.delete(key)).then(() => undefined)
}
