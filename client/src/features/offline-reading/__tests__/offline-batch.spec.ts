import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookCard } from '@bookorbit/types'
import { api } from '@/lib/api'
import { planOfflineBatch, runOfflineBatch, type OfflineBatchProgress } from '../lib/offline-batch'
import type { keepBookWithPosition } from '../lib/keep-book'
import { listOfflineFileIds, type OfflineBookInput } from '../lib/offline-books'

vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api')>()), api: vi.fn<typeof api>() }))
vi.mock('../lib/offline-books', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/offline-books')>()
  return { ...actual, listOfflineFileIds: vi.fn<typeof actual.listOfflineFileIds>() }
})

const card = (id: number, files: { id: number; format: string | null; role?: string; sizeBytes?: number }[]) =>
  ({
    id,
    title: `Book ${id}`,
    authors: ['Author'],
    files: files.map((f) => ({ role: 'primary', sizeBytes: 1000, ...f })),
  }) as unknown as BookCard

const page = (items: BookCard[], total: number) => new Response(JSON.stringify({ items, total }), { status: 200 })

const book = (fileId: number): OfflineBookInput => ({ fileId, bookId: fileId, format: 'epub', title: `Book ${fileId}`, authors: [] })

describe('planOfflineBatch', () => {
  beforeEach(() => {
    vi.mocked(api).mockReset()
  })

  it('pages through a series and sorts books into kept, to keep and not keepable', async () => {
    vi.mocked(listOfflineFileIds).mockResolvedValue([11])
    const first = Array.from({ length: 100 }, (_, i) => card(i + 1, [{ id: i + 10, format: 'epub' }]))
    const second = [
      card(101, [{ id: 500, format: 'cbz' }]),
      card(102, [
        { id: 501, format: 'm4b', role: 'primary' },
        { id: 502, format: 'pdf', role: 'content' },
      ]),
      card(103, []),
    ]
    vi.mocked(api).mockResolvedValueOnce(page(first, 103)).mockResolvedValueOnce(page(second, 103))

    const plan = await planOfflineBatch({ kind: 'series', id: 7, name: 'Mistborn' })

    expect(vi.mocked(api).mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/series/7/books?page=0&size=100&sort=seriesIndex&order=asc&collapseLinked=true',
      '/api/v1/series/7/books?page=1&size=100&sort=seriesIndex&order=asc&collapseLinked=true',
    ])
    expect(plan.totalBooks).toBe(103)
    expect(plan.keptFileIds).toEqual([11])
    expect(plan.unsupported).toBe(1)
    expect(plan.withoutFile).toBe(1)
    expect(plan.toKeep).toHaveLength(100)
    expect(plan.toKeep.at(-1)).toEqual({ fileId: 502, bookId: 102, format: 'pdf', title: 'Book 102', authors: ['Author'] })
    expect(plan.bytesToKeep).toBe(100 * 1000)
  })

  it('reads a collection from its own book list', async () => {
    vi.mocked(listOfflineFileIds).mockResolvedValue([])
    vi.mocked(api).mockResolvedValueOnce(page([card(1, [{ id: 3, format: 'epub' }])], 1))
    await planOfflineBatch({ kind: 'collection', id: 4, name: 'Favourites' })
    expect(vi.mocked(api).mock.calls[0]?.[0]).toBe('/api/v1/collections/4/books?page=0&size=100')
  })
})

describe('runOfflineBatch', () => {
  it('keeps books one at a time and carries on past a failed book', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const keep = vi.fn<typeof keepBookWithPosition>(async (input) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await Promise.resolve()
      inFlight--
      if (input.fileId === 2) throw new Error('Could not download the book (500)')
      return {} as never
    })
    const progress: OfflineBatchProgress[] = []
    const result = await runOfflineBatch([book(1), book(2), book(3)], {
      signal: new AbortController().signal,
      onProgress: (p) => progress.push(p),
      keep,
    })
    expect(keep).toHaveBeenCalledTimes(3)
    expect(maxInFlight).toBe(1)
    expect(result).toEqual({
      succeeded: 2,
      failures: [{ title: 'Book 2', message: 'Could not download the book (500)' }],
      cancelled: false,
      outOfSpace: false,
    })
    expect(progress.at(-1)).toEqual({ done: 3, total: 3, current: null })
  })

  it('stops when cancelled', async () => {
    const controller = new AbortController()
    const keep = vi.fn<typeof keepBookWithPosition>(async () => {
      controller.abort()
      throw new DOMException('aborted', 'AbortError')
    })
    const result = await runOfflineBatch([book(1), book(2)], { signal: controller.signal, onProgress: () => {}, keep })
    expect(keep).toHaveBeenCalledTimes(1)
    expect(result.cancelled).toBe(true)
    expect(result.failures).toEqual([])
  })

  it('stops when the device runs out of space', async () => {
    const keep = vi.fn<typeof keepBookWithPosition>(async () => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    const result = await runOfflineBatch([book(1), book(2)], { signal: new AbortController().signal, onProgress: () => {}, keep })
    expect(keep).toHaveBeenCalledTimes(1)
    expect(result.outOfSpace).toBe(true)
  })
})
