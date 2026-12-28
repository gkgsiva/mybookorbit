import { computed, ref } from 'vue'
import type { MamSearch } from '@bookorbit/types'

import { fetchMamSearch, startMamSearch } from '../api/book-sources.api'
import { usePolling } from './usePolling'

/** A MyAnonamouse search for one book, followed until the helper has answered. */
export function useMamSearch(bookId: () => number) {
  const search = ref<MamSearch | null>(null)
  const failure = ref<string | null>(null)
  const starting = ref(false)
  const polling = usePolling(poll)

  const searching = computed(() => starting.value || search.value?.state === 'waiting')
  const error = computed(() => failure.value ?? search.value?.error ?? null)

  async function attempt(action: () => Promise<MamSearch>): Promise<boolean> {
    try {
      search.value = await action()
      failure.value = null
    } catch (caught) {
      search.value = null
      failure.value = caught instanceof Error ? caught.message : String(caught)
    }
    return search.value?.state === 'waiting'
  }

  async function poll(): Promise<boolean> {
    const id = search.value?.id
    return id !== undefined && (await attempt(() => fetchMamSearch(bookId(), id)))
  }

  async function start(query: string) {
    polling.stop()
    starting.value = true
    if (await attempt(() => startMamSearch(bookId(), query))) polling.start()
    starting.value = false
  }

  return { search, searching, error, start }
}
