import { ref } from 'vue'
import { fetchHardcoverLibraryIds } from '../api/hardcover-library.api'

const ids = ref<Set<number>>(new Set())
let loading: Promise<void> | null = null

/** Which libraries were built from Hardcover, loaded once and shared by every caller. */
export function useHardcoverLibraryIds() {
  function load(force = false): Promise<void> {
    if (loading && !force) return loading
    loading = fetchHardcoverLibraryIds()
      .then((list) => {
        ids.value = new Set(list)
      })
      .catch(() => {
        ids.value = new Set()
      })
    return loading
  }

  function add(id: number): void {
    ids.value = new Set([...ids.value, id])
  }

  return { ids, load, add }
}
