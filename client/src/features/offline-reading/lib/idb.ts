import { i18n } from '@/i18n'

export type IdbKey = number | string

export interface IdbStores<S extends string> {
  get<T>(store: S, key: IdbKey): Promise<T | undefined>
  /** In the order of `keys`, leaving out those that are not there. */
  getMany<T>(store: S, keys: readonly IdbKey[]): Promise<T[]>
  getAll<T>(store: S, prefix?: string): Promise<T[]>
  getAllKeys(store: S, prefix?: string): Promise<IdbKey[]>
  put<T>(store: S, key: IdbKey, value: T): Promise<void>
  putMany<T>(store: S, entries: ReadonlyArray<readonly [IdbKey, T]>): Promise<void>
  deleteMany(store: S, keys: readonly IdbKey[]): Promise<void>
}

function prefixRange(prefix: string | undefined): IDBKeyRange | undefined {
  return prefix === undefined ? undefined : IDBKeyRange.bound(prefix, `${prefix}\uffff`)
}

/** A small promise wrapper around one IndexedDB database with out-of-line keys. */
export function createIdb<S extends string>(name: string, stores: readonly S[]): IdbStores<S> {
  let dbPromise: Promise<IDBDatabase> | null = null

  function open(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error(i18n.global.t('offlineReading.errors.unsupportedBrowser')))
        return
      }
      const request = indexedDB.open(name, 1)
      request.onupgradeneeded = () => {
        for (const store of stores) request.result.createObjectStore(store)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error(i18n.global.t('offlineReading.errors.openStore')))
    })
    dbPromise.catch(() => {
      dbPromise = null
    })
    return dbPromise
  }

  async function run<T>(store: S, mode: IDBTransactionMode, work: (s: IDBObjectStore) => () => T): Promise<T> {
    const db = await open()
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode)
      const result = work(tx.objectStore(store))
      tx.oncomplete = () => resolve(result())
      tx.onerror = () => reject(tx.error ?? new Error(i18n.global.t('offlineReading.errors.store')))
      tx.onabort = () => reject(tx.error ?? new Error(i18n.global.t('offlineReading.errors.store')))
    })
  }

  function read<T>(store: S, request: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    return run(store, 'readonly', (s) => {
      const pending = request(s)
      return () => pending.result as T
    })
  }

  function write(store: S, work: (s: IDBObjectStore) => void): Promise<void> {
    return run(store, 'readwrite', (s) => {
      work(s)
      return () => undefined
    })
  }

  return {
    get: (store, key) => read(store, (s) => s.get(key)),
    getMany: <T>(store: S, keys: readonly IdbKey[]) =>
      run(store, 'readonly', (s) => {
        const pending = keys.map((key) => s.get(key))
        return () => pending.map((request) => request.result as T | undefined).filter((value): value is T => value !== undefined)
      }),
    getAll: (store, prefix) => read(store, (s) => s.getAll(prefixRange(prefix))),
    getAllKeys: (store, prefix) => read(store, (s) => s.getAllKeys(prefixRange(prefix))),
    put: (store, key, value) => write(store, (s) => void s.put(value, key)),
    putMany: (store, entries) =>
      write(store, (s) => {
        for (const [key, value] of entries) s.put(value, key)
      }),
    deleteMany: (store, keys) =>
      write(store, (s) => {
        for (const key of keys) s.delete(key)
      }),
  }
}
