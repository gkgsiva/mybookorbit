import { ref } from 'vue'
import type { MamDownload, MamDownloadStatus } from '@bookorbit/types'

import { chooseMamFile, fetchMamDownload, startMamDownload, stopMamDownload } from '../api/book-sources.api'
import { usePolling } from './usePolling'

const isUnderWay = (download: MamDownload | null) => download !== null && download.state !== 'error'

/** The torrent being fetched for a book, followed until its file is in the book. It goes on without this page. */
export function useMamDownload(bookId: () => number, onAdded: () => void) {
  const download = ref<MamDownload | null>(null)
  const error = ref<string | null>(null)
  const polling = usePolling(poll)

  async function attempt<T>(action: () => Promise<T>): Promise<T | null> {
    try {
      const result = await action()
      error.value = null
      return result
    } catch (caught) {
      error.value = caught instanceof Error ? caught.message : String(caught)
      return null
    }
  }

  function show(status: MamDownloadStatus) {
    download.value = status.download
    if (isUnderWay(download.value)) polling.start()
  }

  async function poll(): Promise<boolean> {
    const id = bookId()
    const before = download.value
    const status = await attempt(() => fetchMamDownload(id))
    // Stopped, or moved to another book, while the answer was on its way.
    if (id !== bookId() || download.value !== before) return false
    if (!status) return true
    download.value = status.download
    if (!status.download) onAdded()
    return isUnderWay(status.download)
  }

  async function load() {
    const id = bookId()
    polling.stop()
    download.value = null
    const status = await attempt(() => fetchMamDownload(id))
    if (status && id === bookId()) show(status)
  }

  async function start(searchId: string, torrentId: number, useWedge: boolean): Promise<boolean> {
    const status = await attempt(() => startMamDownload(bookId(), searchId, torrentId, useWedge))
    if (status) show(status)
    return status !== null
  }

  async function choose(path: string) {
    const chosen = await attempt(async () => {
      await chooseMamFile(bookId(), path)
      return true
    })
    if (chosen && download.value) show({ download: { ...download.value, state: 'waiting' } })
  }

  async function stop() {
    const stopped = download.value
    polling.stop()
    // Cleared first, so that an answer still on its way is not taken for a finished download.
    download.value = null
    await attempt(() => stopMamDownload(bookId()))
    if (error.value) show({ download: stopped })
  }

  return { download, error, load, start, choose, stop }
}
