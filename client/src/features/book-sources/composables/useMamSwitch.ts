import { ref } from 'vue'
import type { MamSwitchState } from '@bookorbit/types'

import { fetchMamSwitch, setMamSwitch } from '../api/book-sources.api'
import { forgetBookSources } from './useBookSources'

export function useMamSwitch() {
  const state = ref<MamSwitchState | null>(null)
  const saving = ref(false)
  const error = ref<string | null>(null)

  async function load(): Promise<void> {
    // Without an answer the card stays away; the rest of the page does not depend on it.
    state.value = await fetchMamSwitch().catch(() => null)
  }

  async function save(enabled: boolean): Promise<void> {
    if (saving.value) return
    saving.value = true
    error.value = null
    try {
      state.value = await setMamSwitch(enabled)
      forgetBookSources()
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      saving.value = false
    }
  }

  return { state, saving, error, load, save }
}
