import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import type { HardcoverLibrarySummary, HardcoverUnmatchedBook, UpdateHardcoverLibraryPayload } from '@bookorbit/types'
import {
  autoMatch as autoMatchRequest,
  fetchHardcoverLibrary,
  fetchUnmatched,
  matchBook as matchBookRequest,
  startHardcoverSync,
  updateHardcoverLibrary,
} from '../api/hardcover-library.api'

const POLL_MS = 2000
export const UNMATCHED_PAGE_SIZE = 25

/** State of one Hardcover library page: its summary, running jobs, and the unmatched books. */
export function useHardcoverLibrary(libraryId: Ref<number>) {
  const summary = ref<HardcoverLibrarySummary | null>(null)
  const error = ref<string | null>(null)
  const items = ref<HardcoverUnmatchedBook[]>([])
  const total = ref(0)
  const page = ref(1)
  const query = ref('')
  const loadingBooks = ref(false)
  /** Books whose match was asked for and has not finished yet. */
  const pending = ref<Set<number>>(new Set())
  let timer: ReturnType<typeof setTimeout> | null = null

  const busy = computed(() => summary.value?.syncJob.state === 'running' || summary.value?.matchJob.state === 'running')
  const pageCount = computed(() => Math.max(1, Math.ceil(total.value / UNMATCHED_PAGE_SIZE)))

  async function loadSummary(): Promise<void> {
    try {
      const wasBusy = busy.value
      summary.value = await fetchHardcoverLibrary(libraryId.value)
      error.value = null
      if (wasBusy && !busy.value) {
        pending.value = new Set()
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
      const result = await fetchUnmatched(libraryId.value, page.value, UNMATCHED_PAGE_SIZE, query.value)
      items.value = result.items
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

  function save(payload: UpdateHardcoverLibraryPayload) {
    return run(async () => {
      const saved = await updateHardcoverLibrary(libraryId.value, payload)
      await loadBooks()
      return saved
    })
  }

  watch([page, query], () => void loadBooks())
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

  return { summary, error, items, total, page, pageCount, query, loadingBooks, pending, busy, sync, autoMatch, match, save, reload: loadBooks }
}
