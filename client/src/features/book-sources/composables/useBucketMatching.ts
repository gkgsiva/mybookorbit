import { computed, ref, watch } from 'vue'
import type { BooksWithoutFilePage, BucketMatchRun } from '@bookorbit/types'

import { fetchBooksWithoutFile, fetchMatchStatus, matchLibrary } from '../api/book-sources.api'
import { usePolling } from './usePolling'

const PAGE_SIZE = 25

/** The books of a library without a file, a page at a time, and the run that matches all clear ones. */
export function useBucketMatching(libraryId: () => number) {
  const query = ref('')
  const page = ref(1)
  const result = ref<BooksWithoutFilePage | null>(null)
  const loading = ref(false)
  const loadFailed = ref(false)
  const status = ref<BucketMatchRun | null>(null)
  const starting = ref(false)
  const startError = ref<string | null>(null)
  /** Set once a match run asked for here found nothing it was sure of. */
  const nothingClear = ref(false)
  const polling = usePolling(poll)
  let latest = 0
  let askedHere = false

  const pageCount = computed(() => Math.max(1, Math.ceil((result.value?.total ?? 0) / PAGE_SIZE)))

  async function load() {
    const request = ++latest
    loading.value = true
    loadFailed.value = false
    try {
      const loaded = await fetchBooksWithoutFile(libraryId(), page.value, PAGE_SIZE, query.value.trim())
      if (request !== latest) return
      result.value = loaded
      if (loaded.items.length === 0 && page.value > 1) page.value = pageCount.value
    } catch {
      if (request === latest) loadFailed.value = true
    } finally {
      if (request === latest) loading.value = false
    }
  }

  async function poll(): Promise<boolean> {
    const id = libraryId()
    try {
      const next = await fetchMatchStatus(id)
      if (id !== libraryId()) return false
      const finished = status.value?.running && !next.running
      status.value = next
      if (!next.running && askedHere) {
        askedHere = false
        startError.value = next.error
        nothingClear.value = !next.error && next.total === 0
      }
      if (finished) void load()
      return next.running
    } catch {
      return false
    }
  }

  async function matchAll() {
    starting.value = true
    startError.value = null
    nothingClear.value = false
    try {
      status.value = await matchLibrary(libraryId())
      askedHere = true
      polling.start()
    } catch (error) {
      startError.value = error instanceof Error ? error.message : String(error)
    } finally {
      starting.value = false
    }
  }

  watch(query, () => {
    page.value = 1
  })
  watch([page, query], load)
  watch(
    libraryId,
    async () => {
      result.value = null
      status.value = null
      askedHere = false
      page.value = 1
      void load()
      if (await poll()) polling.start()
    },
    { immediate: true },
  )

  return { query, page, pageCount, result, loading, loadFailed, status, starting, startError, nothingClear, load, matchAll }
}
