import type { BookCard } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { api } from '@/lib/api'
import { keepBookWithPosition } from './keep-book'
import { listOfflineFileIds, pickOfflineFile, removeOfflineBook, type OfflineBookInput } from './offline-books'

/** A series or collection whose books can be kept offline together. */
export interface OfflineBatchSource {
  kind: 'series' | 'collection'
  id: number
  name: string
}

/** What keeping a series or collection offline would do, read from its book list. */
export interface OfflineBatchPlan {
  totalBooks: number
  toKeep: OfflineBookInput[]
  bytesToKeep: number
  keptFileIds: number[]
  /** Books that are only metadata so far. */
  withoutFile: number
  unsupported: number
}

export interface OfflineBatchFailure {
  title: string
  message: string
}

export interface OfflineBatchProgress {
  done: number
  total: number
  current: string | null
}

export interface OfflineBatchResult {
  succeeded: number
  failures: OfflineBatchFailure[]
  cancelled: boolean
  outOfSpace: boolean
}

const PAGE_SIZE = 100
/** 20,000 books: far past any series, and a stop for a collection whose total keeps moving. */
const MAX_PAGES = 200

interface SourcePage {
  items: BookCard[]
  total: number
}

async function fetchSourcePage(source: OfflineBatchSource, page: number, signal?: AbortSignal): Promise<SourcePage> {
  const url =
    source.kind === 'series'
      ? `/api/v1/series/${source.id}/books?page=${page}&size=${PAGE_SIZE}&sort=seriesIndex&order=asc&collapseLinked=true`
      : `/api/v1/collections/${source.id}/books?page=${page}&size=${PAGE_SIZE}`
  const res = await api(url, { signal })
  if (!res.ok) throw new Error(i18n.global.t('offlineReading.errors.bookList', { status: res.status }))
  const data = (await res.json()) as SourcePage
  return { items: data.items ?? [], total: data.total ?? 0 }
}

export function offlineInputFromCard(card: BookCard): (OfflineBookInput & { sizeBytes: number }) | null {
  const file = pickOfflineFile(card.files)
  if (!file) return null
  return {
    fileId: file.id,
    bookId: card.id,
    format: file.format,
    title: card.title ?? i18n.global.t('offlineReading.bookFallback', { id: card.id }),
    authors: card.authors,
    sizeBytes: file.sizeBytes ?? 0,
  }
}

/** Walks the book list page by page and sorts its books into kept, still to keep, and not keepable. */
export async function planOfflineBatch(source: OfflineBatchSource, signal?: AbortSignal): Promise<OfflineBatchPlan> {
  const kept = new Set(await listOfflineFileIds())
  const plan: OfflineBatchPlan = { totalBooks: 0, toKeep: [], bytesToKeep: 0, keptFileIds: [], withoutFile: 0, unsupported: 0 }
  const seen = new Set<number>()
  for (let page = 0; page < MAX_PAGES; page++) {
    const { items, total } = await fetchSourcePage(source, page, signal)
    for (const card of items) {
      plan.totalBooks++
      const input = offlineInputFromCard(card)
      if (!input) {
        if (card.files.length === 0) plan.withoutFile++
        else plan.unsupported++
        continue
      }
      if (seen.has(input.fileId)) continue
      seen.add(input.fileId)
      if (kept.has(input.fileId)) {
        plan.keptFileIds.push(input.fileId)
        continue
      }
      const { sizeBytes, ...book } = input
      plan.toKeep.push(book)
      plan.bytesToKeep += sizeBytes
    }
    if (items.length < PAGE_SIZE || (page + 1) * PAGE_SIZE >= total) break
  }
  return plan
}

function isOutOfSpace(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === 'QuotaExceededError'
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

interface RunOptions {
  signal: AbortSignal
  onProgress: (progress: OfflineBatchProgress) => void
  keep?: typeof keepBookWithPosition
}

/**
 * Keeps the books one at a time, so a phone on mobile data is never asked for several large files at
 * once. A failed book is noted and skipped; running out of space stops the run, since every later
 * book would fail the same way.
 */
export async function runOfflineBatch(books: readonly OfflineBookInput[], options: RunOptions): Promise<OfflineBatchResult> {
  const { signal, onProgress, keep = keepBookWithPosition } = options
  const result: OfflineBatchResult = { succeeded: 0, failures: [], cancelled: false, outOfSpace: false }
  for (const [index, book] of books.entries()) {
    if (signal.aborted) break
    onProgress({ done: index, total: books.length, current: book.title })
    try {
      await keep(book, { signal })
      result.succeeded++
    } catch (reason) {
      if (signal.aborted) break
      result.failures.push({ title: book.title, message: messageOf(reason) })
      if (isOutOfSpace(reason)) {
        result.outOfSpace = true
        break
      }
    }
  }
  result.cancelled = signal.aborted
  onProgress({ done: result.succeeded + result.failures.length, total: books.length, current: null })
  return result
}

/** Removes the kept copies one by one and returns how many went. */
export async function removeOfflineBatch(fileIds: readonly number[], onProgress: (progress: OfflineBatchProgress) => void): Promise<number> {
  let removed = 0
  for (const [index, fileId] of fileIds.entries()) {
    onProgress({ done: index, total: fileIds.length, current: null })
    try {
      await removeOfflineBook(fileId)
      removed++
    } catch {
      // A copy that will not go stays listed on the Offline books page, where it can be removed alone.
    }
  }
  onProgress({ done: fileIds.length, total: fileIds.length, current: null })
  return removed
}
