import { onBeforeUnmount, ref } from 'vue'
import type { IrcJobView } from '@bookorbit/types'
import { fetchIrcJob, startIrcDownload, startIrcSearch } from '../api/hardcover-library.api'

const POLL_MS = 2000

/** An IRC search for one book, and the download of the result you pick, polled until each ends. */
export function useIrcDownload(libraryId: () => number, bookId: () => number, onDownloaded: () => void) {
  const search = ref<IrcJobView | null>(null)
  const download = ref<IrcJobView | null>(null)
  const error = ref<string | null>(null)
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const finished = (job: IrcJobView | null) => !job || job.state === 'done' || job.state === 'error'

  function schedule(): void {
    if (timer) clearTimeout(timer)
    timer = null
    if (stopped || (finished(search.value) && finished(download.value))) return
    timer = setTimeout(() => void poll(), POLL_MS)
  }

  async function poll(): Promise<void> {
    try {
      if (search.value && !finished(search.value)) search.value = await fetchIrcJob(libraryId(), bookId(), search.value.id)
      if (download.value && !finished(download.value)) {
        download.value = await fetchIrcJob(libraryId(), bookId(), download.value.id)
        if (download.value.state === 'done') onDownloaded()
      }
      error.value = null
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
      return
    }
    schedule()
  }

  async function startSearch(query?: string): Promise<void> {
    try {
      download.value = null
      search.value = await startIrcSearch(libraryId(), bookId(), query)
      error.value = null
      schedule()
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    }
  }

  async function startDownload(index: number): Promise<void> {
    if (!search.value) return
    try {
      download.value = await startIrcDownload(libraryId(), bookId(), search.value.id, index)
      error.value = null
      schedule()
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    }
  }

  onBeforeUnmount(() => {
    stopped = true
    if (timer) clearTimeout(timer)
  })

  return { search, download, error, startSearch, startDownload }
}
