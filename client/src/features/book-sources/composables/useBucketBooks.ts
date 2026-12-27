import { computed, reactive, ref, watch } from 'vue'
import type { BucketBookChoice, BucketBookFilter, BucketBookPage, BucketBooksStatus, EditBucketBookPayload } from '@bookorbit/types'

import {
  createBucketBooks,
  createClearBucketBooks,
  editBucketBook,
  fetchBucketBooks,
  fetchBucketBooksStatus,
  hideBucketBooks,
  scanBucket,
  stopCreatingBucketBooks,
} from '../api/book-sources.api'
import { usePolling } from './usePolling'

const PAGE_SIZE = 25

/** The books suggested from bucket files for one library, and the runs that read the bucket and make books. */
export function useBucketBooks(libraryId: () => number) {
  const query = ref('')
  const show = ref<BucketBookFilter>('all')
  const page = ref(1)
  const result = ref<BucketBookPage | null>(null)
  const loading = ref(false)
  const loadFailed = ref(false)
  const status = ref<BucketBooksStatus | null>(null)
  const busy = ref(false)
  const actionError = ref<string | null>(null)
  const options = reactive({ allFormats: false, findDetails: true })
  const polling = usePolling(poll)
  let latest = 0

  const pageCount = computed(() => Math.max(1, Math.ceil((result.value?.total ?? 0) / PAGE_SIZE)))

  async function load() {
    const request = ++latest
    loading.value = true
    loadFailed.value = false
    try {
      const loaded = await fetchBucketBooks(libraryId(), { page: page.value, size: PAGE_SIZE, q: query.value.trim(), show: show.value })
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
      const next = await fetchBucketBooksStatus(id)
      if (id !== libraryId()) return false
      const before = status.value
      status.value = next
      if ((before?.scan.running && !next.scan.running) || (before?.create.running && !next.create.running)) void load()
      return next.scan.running || next.create.running
    } catch {
      return id === libraryId()
    }
  }

  async function act(action: () => Promise<void>): Promise<boolean> {
    busy.value = true
    actionError.value = null
    try {
      await action()
      return true
    } catch (error) {
      actionError.value = error instanceof Error ? error.message : String(error)
      return false
    } finally {
      busy.value = false
    }
  }

  const scan = () =>
    act(async () => {
      const started = await scanBucket()
      if (status.value) status.value.scan = started
      polling.start()
    })

  const createClear = () =>
    act(async () => {
      const started = await createClearBucketBooks(libraryId(), { ...options })
      if (status.value) status.value.create = started
      polling.start()
    })

  const create = (items: BucketBookChoice[]) =>
    act(async () => {
      const started = await createBucketBooks(libraryId(), { ...options, items })
      if (status.value) status.value.create = started
      polling.start()
    })

  const stop = () =>
    act(async () => {
      await stopCreatingBucketBooks(libraryId())
    })

  const edit = (workId: string, payload: EditBucketBookPayload) =>
    act(async () => {
      await editBucketBook(workId, payload)
      await load()
    })

  const hide = (workId: string, hidden: boolean) =>
    act(async () => {
      await hideBucketBooks([workId], hidden)
      await load()
    })

  watch([query, show], () => {
    page.value = 1
  })
  watch([page, query, show], load)
  watch(
    libraryId,
    async () => {
      result.value = null
      status.value = null
      page.value = 1
      void load()
      const running = await poll()
      if (running) polling.start()
      // Only files that are new since the last time are read, so this is quick after the first visit.
      if (status.value && !(status.value as BucketBooksStatus).scan.running && !(status.value as BucketBooksStatus).scan.finishedAt) void scan()
    },
    { immediate: true },
  )

  return {
    query,
    show,
    page,
    pageCount,
    result,
    loading,
    loadFailed,
    status,
    busy,
    actionError,
    options,
    load,
    scan,
    createClear,
    create,
    stop,
    edit,
    hide,
  }
}
