import { ref } from 'vue'
import type { IrcJobView } from '@bookorbit/types'

import { fetchIrcJob, startIrcDownload, startIrcSearch } from '../api/book-sources.api'
import { usePolling } from './usePolling'

export const isRunning = (job: IrcJobView | null) => job?.state === 'queued' || job?.state === 'running'

/** An IRC search for one book, and the download of the result you pick, followed until each ends. */
export function useIrcDownload(bookId: () => number, onDownloaded: () => void) {
  const search = ref<IrcJobView | null>(null)
  const download = ref<IrcJobView | null>(null)
  const error = ref<string | null>(null)
  const polling = usePolling(poll)

  async function attempt(action: () => Promise<void>): Promise<boolean> {
    try {
      await action()
      error.value = null
      return true
    } catch (caught) {
      error.value = caught instanceof Error ? caught.message : String(caught)
      return false
    }
  }

  async function poll(): Promise<boolean> {
    const ok = await attempt(async () => {
      if (search.value && isRunning(search.value)) search.value = await fetchIrcJob(bookId(), search.value.id)
      if (download.value && isRunning(download.value)) {
        download.value = await fetchIrcJob(bookId(), download.value.id)
        if (download.value.state === 'done') onDownloaded()
      }
    })
    return ok && (isRunning(search.value) || isRunning(download.value))
  }

  async function startSearch(query: string) {
    download.value = null
    if (await attempt(async () => void (search.value = await startIrcSearch(bookId(), query)))) polling.start()
  }

  async function startDownload(index: number) {
    const searchId = search.value?.id
    if (!searchId) return
    if (await attempt(async () => void (download.value = await startIrcDownload(bookId(), searchId, index)))) polling.start()
  }

  return { search, download, error, startSearch, startDownload }
}
