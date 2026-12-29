import { ref } from 'vue'
import type { AutoMatchState } from '@bookorbit/types'

import { fetchAutoMatch, setAutoMatch } from '../api/book-sources.api'

export function useAutoMatch(libraryId: number) {
  const state = ref<AutoMatchState | null>(null)
  const saving = ref(false)
  const error = ref<string | null>(null)

  async function load(): Promise<void> {
    // Without an answer the card stays away; matching by hand does not depend on it.
    state.value = await fetchAutoMatch(libraryId).catch(() => null)
  }

  async function save(enabled: boolean): Promise<void> {
    if (saving.value) return
    saving.value = true
    error.value = null
    try {
      state.value = await setAutoMatch(libraryId, enabled)
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      saving.value = false
    }
  }

  return { state, saving, error, load, save }
}
