import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import type { HardcoverLibrarySummary, HardcoverMatchedBook, HardcoverUnmatchedBook, UpdateHardcoverLibraryPayload } from '@bookorbit/types'
import {
  autoMatch as autoMatchRequest,
  fetchHardcoverLibrary,
  fetchMatched,
  fetchUnmatched,
  matchBook as matchBookRequest,
  startHardcoverSync,
  unmatchBook,
  updateHardcoverLibrary,
} from '../api/hardcover-library.api'
import { useCollections } from '@/features/collection/composables/useCollections'
import { useLibraries } from '@/features/library/composables/useLibraries'

const POLL_MS = 2000
export const UNMATCHED_PAGE_SIZE = 25

export type HardcoverBookTab = 'unmatched' | 'matched'

/** State of one Hardcover library page: its summary, running jobs, and its unmatched or matched books. */
export function useHardcoverLibrary(libraryId: Ref<number>) {
  const summary = ref<HardcoverLibrarySummary | null>(null)
  const error = ref<string | null>(null)
  const tab = ref<HardcoverBookTab>('unmatched')
  const items = ref<HardcoverUnmatchedBook[]>([])
  const matchedItems = ref<HardcoverMatchedBook[]>([])
  const total = ref(0)
  const page = ref(1)
  const query = ref('')
  const loadingBooks = ref(false)
  /** Books whose match was asked for and has not finished yet. */
  const pending = ref<Set<number>>(new Set())
  let timer: ReturnType<typeof setTimeout> | null = null
  const { refreshLibraries } = useLibraries()
  const { refreshCollections } = useCollections()

  const busy = computed(() => [summary.value?.syncJob, summary.value?.matchJob, summary.value?.collectionJob].some((job) => job?.state === 'running'))
  const pageCount = computed(() => Math.max(1, Math.ceil(total.value / UNMATCHED_PAGE_SIZE)))

  /** A sync adds collections, and a new library may not be in the sidebar yet: both are cached lists. */
  function refreshSidebar(): void {
    void refreshLibraries()
    void refreshCollections()
  }

  async function loadSummary(): Promise<void> {
    try {
      const wasBusy = busy.value
      const first = summary.value?.libraryId !== libraryId.value
      summary.value = await fetchHardcoverLibrary(libraryId.value)
      error.value = null
      if (first) refreshSidebar()
      if (wasBusy && !busy.value) {
        pending.value = new Set()
        refreshSidebar()
        await loadBooks()
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    }
    schedule()
  }

  function schedule(): void {
    if (timer) clearTimeout(timer)
    timer = busy.value ? setTimeout(() => void loadSummary(), POLL_MS) : null
  }

  async function loadBooks(): Promise<void> {
    loadingBooks.value = true
    try {
      let result: { items: unknown[]; total: number }
      if (tab.value === 'matched') {
        const matched = await fetchMatched(libraryId.value, page.value, UNMATCHED_PAGE_SIZE, query.value)
        matchedItems.value = matched.items
        result = matched
      } else {
        const unmatched = await fetchUnmatched(libraryId.value, page.value, UNMATCHED_PAGE_SIZE, query.value)
        items.value = unmatched.items
        result = unmatched
      }
      total.value = result.total
      if (page.value > 1 && result.items.length === 0 && result.total > 0) {
        page.value = Math.ceil(result.total / UNMATCHED_PAGE_SIZE)
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loadingBooks.value = false
    }
  }

  async function run<T>(action: () => Promise<T>): Promise<T | null> {
    try {
      const result = await action()
      error.value = null
      await loadSummary()
      return result
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
      return null
    }
  }

  function sync() {
    return run(() => startHardcoverSync(libraryId.value))
  }

  function autoMatch(minScore?: number) {
    return run(() => autoMatchRequest(libraryId.value, minScore))
  }

  function match(bookId: number, objectKey: string) {
    pending.value = new Set([...pending.value, bookId])
    return run(() => matchBookRequest(libraryId.value, bookId, objectKey))
  }

  /** Links another bucket file to a book that has one, in place of its current file. */
  function changeFile(bookId: number, objectKey: string) {
    pending.value = new Set([...pending.value, bookId])
    return run(() => matchBookRequest(libraryId.value, bookId, objectKey, true))
  }

  async function unmatch(bookId: number) {
    pending.value = new Set([...pending.value, bookId])
    const result = await run(() => unmatchBook(libraryId.value, bookId))
    const next = new Set(pending.value)
    next.delete(bookId)
    pending.value = next
    await loadBooks()
    return result
  }

  function save(payload: UpdateHardcoverLibraryPayload) {
    return run(async () => {
      const saved = await updateHardcoverLibrary(libraryId.value, payload)
      await loadBooks()
      return saved
    })
  }

  watch([page, query], () => void loadBooks())
  watch(tab, () => {
    if (page.value === 1) void loadBooks()
    else page.value = 1
  })
  watch(
    libraryId,
    () => {
      page.value = 1
      void loadSummary()
      void loadBooks()
    },
    { immediate: true },
  )
  onScopeDispose(() => {
    if (timer) clearTimeout(timer)
  })

  return {
    summary,
    error,
    tab,
    items,
    matchedItems,
    total,
    page,
    pageCount,
    query,
    loadingBooks,
    pending,
    busy,
    sync,
    autoMatch,
    match,
    changeFile,
    unmatch,
    save,
    refresh: loadSummary,
    reload: loadBooks,
  }
}
