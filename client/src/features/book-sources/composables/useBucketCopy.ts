import { ref } from 'vue'
import type { BookFileStoreName, BucketCopyStatus } from '@bookorbit/types'

import { copyBucketFile, fetchCopyStatus } from '../api/book-sources.api'
import { usePolling } from './usePolling'

const IDLE: BucketCopyStatus = { state: 'idle', error: null }

/** Copies a file from the bucket or the book server to one book and follows it until it is there or failed. */
export function useBucketCopy(bookId: () => number, onCopied: () => void) {
  const status = ref<BucketCopyStatus>(IDLE)
  const polling = usePolling(poll)

  function apply(next: BucketCopyStatus): boolean {
    status.value = next
    if (next.state === 'done') onCopied()
    return next.state === 'waiting'
  }

  function fail(error: unknown) {
    status.value = { state: 'error', error: error instanceof Error ? error.message : String(error) }
  }

  async function poll(): Promise<boolean> {
    const id = bookId()
    try {
      const next = await fetchCopyStatus(id)
      return id === bookId() && apply(next)
    } catch (error) {
      if (id === bookId()) fail(error)
      return false
    }
  }

  async function copy(key: string, store: BookFileStoreName = 'bucket') {
    status.value = { state: 'waiting', error: null }
    try {
      if (apply(await copyBucketFile(bookId(), key, store))) polling.start()
    } catch (error) {
      fail(error)
    }
  }

  function reset() {
    polling.stop()
    status.value = IDLE
  }

  return { status, copy, reset }
}
