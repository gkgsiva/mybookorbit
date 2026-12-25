import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { claimUnownedRecords } from '../lib/offline-legacy'
import { getOfflineFile, keepBookOffline, listOfflineBooks, listOfflineFileIds, removeOfflineBook, type OfflineBookInput } from '../lib/offline-books'
import { clearOfflineOwner, setOfflineOwner } from '../lib/offline-owner'

type Store = 'books' | 'blobs' | 'progress'
const stores = vi.hoisted(() => ({ books: new Map<unknown, unknown>(), blobs: new Map<unknown, unknown>(), progress: new Map<unknown, unknown>() }))

function entries(store: Store, prefix?: string) {
  return [...stores[store].entries()].filter(([key]) => prefix === undefined || String(key).startsWith(prefix))
}

vi.mock('../lib/offline-db', () => ({
  offlineGet: (store: Store, key: unknown) => Promise.resolve(stores[store].get(key)),
  offlineGetAll: (store: Store, prefix?: string) => Promise.resolve(entries(store, prefix).map(([, value]) => value)),
  offlineGetAllKeys: (store: Store, prefix?: string) => Promise.resolve(entries(store, prefix).map(([key]) => key)),
  offlinePut: (store: Store, key: unknown, value: unknown) => Promise.resolve(void stores[store].set(key, value)),
  offlineDelete: (store: Store, key: unknown) => Promise.resolve(void stores[store].delete(key)),
}))
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api')>()), api: vi.fn<typeof api>() }))

const input: OfflineBookInput = { fileId: 9, bookId: 5, format: 'epub', title: 'Mistborn', authors: [] }

describe('books kept offline', () => {
  beforeEach(() => {
    for (const store of Object.values(stores)) store.clear()
    vi.mocked(api).mockImplementation(() => Promise.resolve(new Response('book', { status: 200 })))
    setOfflineOwner(3)
  })

  it('belong to the user who kept them, while the file is stored once', async () => {
    await keepBookOffline(input)
    setOfflineOwner(4)
    expect(await listOfflineBooks()).toEqual([])
    expect(await getOfflineFile(9)).toBeNull()

    await keepBookOffline(input)
    expect(stores.blobs.size).toBe(1)
    await removeOfflineBook(9)
    expect(await listOfflineFileIds()).toEqual([])

    setOfflineOwner(3)
    expect(await getOfflineFile(9)).not.toBeNull()
    await removeOfflineBook(9)
    expect(stores.blobs.size).toBe(0)
  })

  it('are out of reach after signing out', async () => {
    await keepBookOffline(input)
    clearOfflineOwner()
    expect(await listOfflineBooks()).toEqual([])
    expect(await getOfflineFile(9)).toBeNull()
    await expect(keepBookOffline(input)).rejects.toThrow('Sign in')
  })

  it('from an earlier version go to the first user who signs in', async () => {
    stores.books.set(9, { ...input, sizeBytes: 4, savedAt: '2026-12-18T00:00:00.000Z', cover: null })
    stores.blobs.set(9, new Blob(['book']))
    stores.progress.set(9, { fileId: 9, flat: {}, pending: null })
    await claimUnownedRecords(3)
    expect(await listOfflineFileIds()).toEqual([9])
    expect(await getOfflineFile(9)).not.toBeNull()
    expect([...stores.progress.keys()]).toEqual(['3:9'])
    await claimUnownedRecords(4)
    setOfflineOwner(4)
    expect(await listOfflineBooks()).toEqual([])
  })
})
