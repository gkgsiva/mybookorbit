import { ref, watch, type Ref } from 'vue'
import type { HardcoverNextBook, HardcoverStatusSyncState } from '@bookorbit/types'
import { fetchNextToRead, fetchStatusSync, setStatusSync } from '../api/hardcover-library.api'

/** What to read next in a Hardcover library. */
export function useHardcoverNext(libraryId: Ref<number>) {
  const items = ref<HardcoverNextBook[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function load(): Promise<void> {
    loading.value = true
    try {
      items.value = await fetchNextToRead(libraryId.value)
      error.value = null
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loading.value = false
    }
  }

  watch(libraryId, () => void load(), { immediate: true })
  return { items, loading, error, reload: load }
}

/** Whether reading status and progress of this library go to Hardcover. */
export function useHardcoverStatusSync(libraryId: Ref<number>) {
  const state = ref<HardcoverStatusSyncState | null>(null)
  const saving = ref(false)
  const error = ref<string | null>(null)

  async function load(): Promise<void> {
    try {
      state.value = await fetchStatusSync(libraryId.value)
      error.value = null
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    }
  }

  async function toggle(enabled: boolean): Promise<void> {
    saving.value = true
    try {
      state.value = await setStatusSync(libraryId.value, enabled)
      error.value = null
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      saving.value = false
    }
  }

  watch(libraryId, () => void load(), { immediate: true })
  return { state, saving, error, toggle }
}
