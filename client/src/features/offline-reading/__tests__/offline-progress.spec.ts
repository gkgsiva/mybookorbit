import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReadingProgressWrite } from '@bookorbit/types'
import { NetworkError, api } from '@/lib/api'
import {
  countQueuedProgress,
  flatFromWrite,
  flushQueuedProgress,
  loadFileProgressWithOffline,
  saveProgressWithOffline,
} from '../lib/offline-progress'
import { setOfflineOwner } from '../lib/offline-owner'
import type { FlatReadingProgress } from '@/lib/reading-progress'

const stores = vi.hoisted(() => ({ books: new Map<unknown, unknown>(), blobs: new Map<unknown, unknown>(), progress: new Map<unknown, unknown>() }))

vi.mock('../lib/offline-db', () => ({
  offlineGet: vi.fn<(store: keyof typeof stores, key: unknown) => Promise<unknown>>((store: keyof typeof stores, key: unknown) =>
    Promise.resolve(stores[store].get(key)),
  ),
  offlineGetAll: vi.fn<(store: keyof typeof stores, prefix: string) => Promise<unknown[]>>((store: keyof typeof stores, prefix: string) =>
    Promise.resolve([...stores[store].entries()].filter(([key]) => String(key).startsWith(prefix)).map(([, value]) => value)),
  ),
  offlinePut: vi.fn<(store: keyof typeof stores, key: unknown, value: unknown) => Promise<void>>(
    (store: keyof typeof stores, key: unknown, value: unknown) => {
      stores[store].set(key, structuredClone(value))
      return Promise.resolve()
    },
  ),
  offlineDelete: vi.fn<(store: keyof typeof stores, key: unknown) => Promise<void>>((store: keyof typeof stores, key: unknown) => {
    stores[store].delete(key)
    return Promise.resolve()
  }),
}))

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: vi.fn<typeof actual.api>() }
})

const write: ReadingProgressWrite = { fileId: 7, kind: 'text', percentage: 42, text: { cfi: 'epubcfi(/6/4)', page: null } }

const serverFlat = (percentage: number): FlatReadingProgress => ({
  ...flatFromWrite({ fileId: 7, percentage }, null),
  updatedAt: '2026-12-01T00:00:00.000Z',
})

describe('offline reading progress', () => {
  beforeEach(() => {
    for (const store of Object.values(stores)) store.clear()
    vi.mocked(api).mockReset()
    setOfflineOwner(3)
    stores.books.set('3:7', { fileId: 7 })
  })

  it('turns a write into the flat position the reader opens at', () => {
    const flat = flatFromWrite({ ...write, kobo: { source: 'a.xhtml' }, narration: { fragment: 'p1', sectionIndex: 2 } }, null)
    expect(flat).toMatchObject({
      fileId: 7,
      percentage: 42,
      cfi: 'epubcfi(/6/4)',
      koboLocationSource: 'a.xhtml',
      mediaOverlayFragment: 'p1',
      mediaOverlaySectionIndex: 2,
    })
    expect(flat.textUpdatedAt).not.toBeNull()
  })

  it('holds a position offline and opens the book there, then sends it when back online', async () => {
    const offline = await saveProgressWithOffline(write, () => Promise.reject(new NetworkError('Failed to fetch')))
    expect(offline.status).toBe(202)
    expect(await countQueuedProgress()).toBe(1)
    const held = stores.progress.get('3:7') as { pending: ReadingProgressWrite }
    expect(held.pending.editedAt).toEqual(expect.any(String))

    const opened = await loadFileProgressWithOffline(7, () => Promise.reject(new NetworkError('Failed to fetch')))
    expect(opened).toMatchObject({ percentage: 42, cfi: 'epubcfi(/6/4)' })

    vi.mocked(api).mockResolvedValue(new Response('{}', { status: 200 }))
    expect(await flushQueuedProgress()).toBe(1)
    const sent = JSON.parse(vi.mocked(api).mock.calls[0]![1]!.body as string) as { writes: ReadingProgressWrite[] }
    expect(sent.writes).toEqual([expect.objectContaining({ fileId: 7, percentage: 42, editedAt: held.pending.editedAt })])
    expect(await countQueuedProgress()).toBe(0)
  })

  it('keeps held positions while the server is still out of reach', async () => {
    await saveProgressWithOffline(write, () => Promise.reject(new NetworkError('Failed to fetch')))
    vi.mocked(api).mockRejectedValue(new NetworkError('Failed to fetch'))
    expect(await flushQueuedProgress()).toBe(0)
    expect(await countQueuedProgress()).toBe(1)
  })

  it('copies the server position of a kept book, but never over a held one', async () => {
    await loadFileProgressWithOffline(7, () => Promise.resolve(serverFlat(10)))
    await vi.waitFor(() => expect((stores.progress.get('3:7') as { flat: FlatReadingProgress }).flat.percentage).toBe(10))

    vi.mocked(api).mockRejectedValue(new NetworkError('Failed to fetch'))
    await saveProgressWithOffline(write, () => Promise.reject(new NetworkError('Failed to fetch')))
    const opened = await loadFileProgressWithOffline(7, () => Promise.resolve(serverFlat(5)))
    expect(opened?.percentage).toBe(42)
    expect((stores.progress.get('3:7') as { flat: FlatReadingProgress }).flat.percentage).toBe(42)
  })

  it('sends a held position before asking the server where the book was left', async () => {
    await saveProgressWithOffline(write, () => Promise.reject(new NetworkError('Failed to fetch')))
    vi.mocked(api).mockResolvedValue(new Response('{}', { status: 200 }))
    const opened = await loadFileProgressWithOffline(7, () => Promise.resolve(serverFlat(60)))
    expect(api).toHaveBeenCalledTimes(1)
    expect(opened?.percentage).toBe(60)
  })

  it('moves the device copy along with positions saved online', async () => {
    await saveProgressWithOffline(write, () => Promise.resolve(new Response('{}', { status: 200 })))
    await vi.waitFor(() => expect((stores.progress.get('3:7') as { flat: FlatReadingProgress }).flat.percentage).toBe(42))
    expect(await countQueuedProgress()).toBe(0)
  })

  it('holds a position when the server is restarting', async () => {
    const res = await saveProgressWithOffline(write, () => Promise.resolve(new Response(null, { status: 503 })))
    expect(res.status).toBe(202)
    expect(await countQueuedProgress()).toBe(1)
  })

  it('gives up the position of a removed book and still sends the others', async () => {
    const offline = () => Promise.reject(new NetworkError('Failed to fetch'))
    await saveProgressWithOffline(write, offline)
    await saveProgressWithOffline({ ...write, fileId: 8 }, offline)
    vi.mocked(api).mockImplementation((_url, init) => {
      const { writes } = JSON.parse(init!.body as string) as { writes: ReadingProgressWrite[] }
      return Promise.resolve(new Response('{}', { status: writes.some((w) => w.fileId === 8) ? 404 : 200 }))
    })
    expect(await flushQueuedProgress()).toBe(1)
    expect(await countQueuedProgress()).toBe(0)
  })

  it('sends many held positions in batches the server accepts', async () => {
    for (let fileId = 1; fileId <= 30; fileId++) {
      await saveProgressWithOffline({ ...write, fileId }, () => Promise.reject(new NetworkError('Failed to fetch')))
    }
    vi.mocked(api).mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })))
    expect(await flushQueuedProgress()).toBe(30)
    const sizes = vi.mocked(api).mock.calls.map(([, init]) => (JSON.parse(init!.body as string) as { writes: unknown[] }).writes.length)
    expect(sizes).toEqual([25, 5])
  })

  it('never sends or shows the positions of another user of the device', async () => {
    await saveProgressWithOffline(write, () => Promise.reject(new NetworkError('Failed to fetch')))
    setOfflineOwner(4)
    expect(await countQueuedProgress()).toBe(0)
    expect(await flushQueuedProgress()).toBe(0)
    expect(await loadFileProgressWithOffline(7, () => Promise.reject(new NetworkError('Failed to fetch')))).toBeNull()
    expect(api).not.toHaveBeenCalled()
    setOfflineOwner(3)
    expect(await countQueuedProgress()).toBe(1)
  })

  it('does not hide other errors', async () => {
    await expect(saveProgressWithOffline(write, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    expect(await countQueuedProgress()).toBe(0)
  })
})
