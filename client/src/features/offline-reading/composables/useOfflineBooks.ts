import { onMounted, onUnmounted, ref } from 'vue'
import { listOfflineBooks, removeOfflineBook, type OfflineBook } from '../lib/offline-books'
import { countHeldMarks, flushHeldMarks } from '../lib/offline-marks'
import { countQueuedProgress, flushQueuedProgress, rememberedProgress } from '../lib/offline-progress'

export interface OfflineBookRow extends OfflineBook {
  percentage: number
  coverUrl: string | null
}

/** The books kept on this device, with their last known position and what is still to sync. */
export function useOfflineBooks() {
  const books = ref<OfflineBookRow[]>([])
  const pending = ref(0)
  const pendingMarks = ref(0)
  const loading = ref(true)
  const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine)
  const syncing = ref(false)
  let urls: string[] = []

  function releaseUrls(): void {
    for (const url of urls) URL.revokeObjectURL(url)
    urls = []
  }

  async function load(): Promise<void> {
    loading.value = true
    try {
      const kept = await listOfflineBooks()
      releaseUrls()
      books.value = await Promise.all(
        kept.map(async (book) => {
          const coverUrl = book.cover ? URL.createObjectURL(book.cover) : null
          if (coverUrl) urls.push(coverUrl)
          return { ...book, coverUrl, percentage: (await rememberedProgress(book.fileId))?.percentage ?? 0 }
        }),
      )
      await countPending()
    } finally {
      loading.value = false
    }
  }

  async function remove(fileId: number): Promise<void> {
    await removeOfflineBook(fileId)
    await load()
  }

  async function countPending(): Promise<void> {
    pending.value = await countQueuedProgress()
    pendingMarks.value = await countHeldMarks()
  }

  async function syncNow(): Promise<number> {
    syncing.value = true
    try {
      const sent = await flushQueuedProgress().catch(() => 0)
      const marks = await flushHeldMarks()
      await countPending()
      return sent + marks.sent
    } finally {
      syncing.value = false
    }
  }

  function handleOnline(): void {
    online.value = true
    void syncNow()
  }

  function handleOffline(): void {
    online.value = false
  }

  onMounted(() => {
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    void load().then(() => {
      if (online.value && pending.value + pendingMarks.value > 0) void syncNow()
    })
  })
  onUnmounted(() => {
    window.removeEventListener('online', handleOnline)
    window.removeEventListener('offline', handleOffline)
    releaseUrls()
  })

  return { books, pending, pendingMarks, loading, online, syncing, load, remove, syncNow }
}
