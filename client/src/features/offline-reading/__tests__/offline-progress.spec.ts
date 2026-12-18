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
import type { FlatReadingProgress } from '@/lib/reading-progress'

const stores = vi.hoisted(() => ({ books: new Map<number, unknown>(), blobs: new Map<number, unknown>(), progress: new Map<number, unknown>() }))

vi.mock('../lib/offline-db', () => ({
  offlineGet: vi.fn<(store: keyof typeof stores, key: number) => Promise<unknown>>((store: keyof typeof stores, key: number) =>
    Promise.resolve(stores[store].get(key)),
  ),
  offlineGetAll: vi.fn<(store: keyof typeof stores) => Promise<unknown[]>>((store: keyof typeof stores) =>
    Promise.resolve([...stores[store].values()]),
  ),
  offlinePut: vi.fn<(store: keyof typeof stores, key: number, value: unknown) => Promise<void>>(
    (store: keyof typeof stores, key: number, value: unknown) => {
      stores[store].set(key, structuredClone(value))
      return Promise.resolve()
    },
  ),
  offlineDelete: vi.fn<(store: keyof typeof stores, key: number) => Promise<void>>((store: keyof typeof stores, key: number) => {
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
    stores.books.set(7, { fileId: 7 })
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
    const held = stores.progress.get(7) as { pending: ReadingProgressWrite }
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
    await vi.waitFor(() => expect((stores.progress.get(7) as { flat: FlatReadingProgress }).flat.percentage).toBe(10))

    await saveProgressWithOffline(write, () => Promise.reject(new NetworkError('Failed to fetch')))
    await loadFileProgressWithOffline(7, () => Promise.resolve(serverFlat(5)))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect((stores.progress.get(7) as { flat: FlatReadingProgress }).flat.percentage).toBe(42)
  })

  it('does not hide other errors', async () => {
    await expect(saveProgressWithOffline(write, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    expect(await countQueuedProgress()).toBe(0)
  })
})
