import { computed, ref, watch, type Ref } from 'vue'
import { canKeepOffline, getOfflineBook, removeOfflineBook, type OfflineBookInput } from '../lib/offline-books'
import { keepBookWithPosition } from '../lib/keep-book'

/** Whether one book file is kept on this device, and the actions to keep or remove it. */
export function useOfflineBook(input: Ref<OfflineBookInput | null>) {
  const kept = ref(false)
  const busy = ref(false)
  const error = ref<string | null>(null)
  const supported = computed(() => !!input.value && canKeepOffline(input.value.format))

  async function refresh(): Promise<void> {
    const current = input.value
    kept.value = current ? (await getOfflineBook(current.fileId)) !== null : false
  }

  async function keep(): Promise<boolean> {
    const current = input.value
    if (!current || !supported.value) return false
    busy.value = true
    error.value = null
    try {
      await keepBookWithPosition(current)
      if (current.format.toLowerCase() === 'pdf') await warmPdfEngine()
      kept.value = true
      return true
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason)
      return false
    } finally {
      busy.value = false
    }
  }

  async function remove(): Promise<void> {
    const current = input.value
    if (!current) return
    busy.value = true
    try {
      await removeOfflineBook(current.fileId)
      kept.value = false
    } finally {
      busy.value = false
    }
  }

  watch(
    () => input.value?.fileId,
    () => void refresh(),
    { immediate: true },
  )

  return { kept, busy, error, supported, keep, remove, refresh }
}

/** Loads the PDF engine once, so the service worker has it for reading without a connection. */
export async function warmPdfEngine(): Promise<void> {
  try {
    const engine = await import('@/features/reader/pdf-v4/pdf-engine')
    await engine.prefetchPdfEngine()
  } catch {
    // The engine is also cached the first time a PDF is opened online.
  }
}
