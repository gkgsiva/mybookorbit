import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RouteLocationNormalized } from 'vue-router'
import type { BookCard, Collection } from '@bookorbit/types'
import { api } from '@/lib/api'
import type { IdbKey } from '../lib/idb'
import { getCachedBooks, getCachedCollection, getCachedThumbnails, getLibraryCachedAt, listCachedCollections } from '../lib/library-cache'
import { cacheLibrary, cacheOneCollection } from '../lib/library-sync'
import { offlineStandIn } from '../lib/offline-route'
import { setOfflineOwner } from '../lib/offline-owner'

vi.mock('../lib/idb', () => ({
  createIdb: () => {
    const stores = new Map<string, Map<IdbKey, unknown>>()
    const store = (name: string) => stores.get(name) ?? stores.set(name, new Map()).get(name)!
    const matching = (name: string, prefix = '') => [...store(name).entries()].filter(([key]) => String(key).startsWith(prefix))
    return {
      get: (name: string, key: IdbKey) => Promise.resolve(store(name).get(key)),
      getMany: (name: string, keys: IdbKey[]) => Promise.resolve(keys.map((key) => store(name).get(key)).filter((value) => value !== undefined)),
      getAll: (name: string, prefix?: string) => Promise.resolve(matching(name, prefix).map(([, value]) => value)),
      getAllKeys: (name: string, prefix?: string) => Promise.resolve(matching(name, prefix).map(([key]) => key)),
      put: (name: string, key: IdbKey, value: unknown) => Promise.resolve(void store(name).set(key, value)),
      putMany: (name: string, entries: [IdbKey, unknown][]) => Promise.resolve(entries.forEach(([key, value]) => store(name).set(key, value))),
      deleteMany: (name: string, keys: IdbKey[]) => Promise.resolve(keys.forEach((key) => store(name).delete(key))),
    }
  },
}))
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api')>()), api: vi.fn<typeof api>() }))

const collection = (id: number, displayOrder = id) =>
  ({ id, name: `Collection ${id}`, icon: null, type: 'custom', description: null, displayOrder }) as unknown as Collection
const card = (id: number, coverVersion = 'v1') =>
  ({ id, title: `Book ${id}`, authors: ['Author'], files: [], hasCover: true, coverVersion }) as unknown as BookCard

let collections: Collection[]
let books: Record<number, BookCard[]>
let requested: string[]

function serve(url: string): Response {
  requested.push(url)
  if (url === '/api/v1/collections') return Response.json(collections)
  const list = /collections\/(\d+)\/books\?page=(\d+)&size=(\d+)/.exec(url)
  if (list) {
    const all = books[Number(list[1])]
    if (!all) return new Response(null, { status: 503 })
    const start = Number(list[2]) * Number(list[3])
    return Response.json({ items: all.slice(start, start + Number(list[3])), total: all.length })
  }
  const one = /collections\/(\d+)$/.exec(url)
  if (one) return Response.json(collection(Number(one[1])))
  return new Response('cover', { status: 200 })
}

const run = () => cacheLibrary(new AbortController().signal)
const thumbnailRequests = () => requested.filter((url) => url.includes('/thumbnail'))
const route = (name: string, params: Record<string, string> = {}) => ({ name, params }) as unknown as RouteLocationNormalized

let owner = 100

describe('the device copy of the library', () => {
  beforeEach(() => {
    setOfflineOwner(++owner)
    requested = []
    collections = [collection(2), collection(1)]
    books = { 1: Array.from({ length: 130 }, (_, i) => card(i + 1)), 2: [card(1), card(500)] }
    vi.mocked(api).mockImplementation((url) => Promise.resolve(serve(String(url))))
  })

  it('holds every collection with all of its books in order', async () => {
    await run()
    expect((await listCachedCollections()).map((c) => [c.id, c.bookIds.length, c.totalBooks])).toEqual([
      [1, 130, 130],
      [2, 2, 2],
    ])
    expect((await getCachedBooks([500, 1])).map((book) => book.title)).toEqual(['Book 500', 'Book 1'])
    expect(await getLibraryCachedAt()).not.toBeNull()
    expect(thumbnailRequests()).toHaveLength(131)
  })

  it('fetches only covers that changed the next time, and drops what no collection lists', async () => {
    await run()
    requested = []
    collections = [collection(2)]
    books = { 2: [card(500, 'v2'), card(1)] }
    await run()
    expect(thumbnailRequests()).toEqual(['/api/v1/books/500/thumbnail'])
    expect(await getCachedCollection(1)).toBeNull()
    expect(await getCachedBooks([7])).toEqual([])
    expect(await getCachedThumbnails([7])).toEqual([])
    expect((await getCachedCollection(2))?.bookIds).toEqual([500, 1])
  })

  it('keeps the earlier copy when the server fails halfway', async () => {
    await run()
    const before = await getLibraryCachedAt()
    books = { 2: [card(1)] }
    await expect(run()).rejects.toThrow('503')
    expect((await getCachedCollection(1))?.bookIds).toHaveLength(130)
    expect(await getLibraryCachedAt()).toBe(before)
  })

  it('copies the one collection being looked at', async () => {
    await cacheOneCollection(2, new AbortController().signal)
    expect((await listCachedCollections()).map((c) => c.id)).toEqual([2])
  })

  it('is not shown to another user of the device', async () => {
    await run()
    setOfflineOwner(++owner)
    expect(await listCachedCollections()).toEqual([])
    expect(await getCachedBooks([1])).toEqual([])
  })

  it('stands in for library pages only while there is no network', async () => {
    await run()
    expect(await offlineStandIn(route('collection', { id: '2' }))).toBeNull()

    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    expect(await offlineStandIn(route('dashboard'))).toEqual({ name: 'offline-books' })
    expect(await offlineStandIn(route('collection', { id: '2' }))).toEqual({ name: 'offline-collection', params: { id: 2 } })
    expect(await offlineStandIn(route('collection', { id: '9' }))).toEqual({ name: 'offline-books', query: { tab: 'collections' } })
    expect(await offlineStandIn(route('book-detail', { bookId: '500' }))).toEqual({ name: 'offline-book', params: { bookId: 500 } })
    expect(await offlineStandIn(route('login'))).toBeNull()
    onLine.mockRestore()
  })
})
