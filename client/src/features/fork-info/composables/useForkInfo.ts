import { ref } from 'vue'
import type { ForkInfoResponse } from '@bookorbit/types'
import { fetchForkInfo } from '../api/fork-info.api'

const info = ref<ForkInfoResponse | null>(null)
const error = ref<string | null>(null)
let loading: Promise<void> | null = null

/** The running build of the fork, loaded once and shared by the sidebar link and the page. */
export function useForkInfo() {
  function load(): Promise<void> {
    loading ??= fetchForkInfo()
      .then((value) => {
        info.value = value
        error.value = null
      })
      .catch((err: unknown) => {
        error.value = err instanceof Error ? err.message : String(err)
        loading = null
      })
    return loading
  }
  void load()
  return { info, error, load }
}
