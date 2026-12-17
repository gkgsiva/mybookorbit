import { computed, ref, watch, type Ref } from 'vue'
import type { HardcoverSeriesProgress } from '@bookorbit/types'
import { fetchSeries } from '../api/hardcover-library.api'

export const SERIES_PAGE_SIZE = 20

/** One page of a Hardcover library's series with the books you have and miss. */
export function useHardcoverSeries(libraryId: Ref<number>) {
  const items = ref<HardcoverSeriesProgress[]>([])
  const total = ref(0)
  const page = ref(1)
  const query = ref('')
  const gapsOnly = ref(false)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const pageCount = computed(() => Math.max(1, Math.ceil(total.value / SERIES_PAGE_SIZE)))

  async function load(): Promise<void> {
    loading.value = true
    try {
      const result = await fetchSeries(libraryId.value, page.value, SERIES_PAGE_SIZE, query.value, gapsOnly.value)
      items.value = result.items
      total.value = result.total
      error.value = null
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loading.value = false
    }
  }

  watch([query, gapsOnly], () => {
    if (page.value === 1) void load()
    else page.value = 1
  })
  watch([libraryId, page], () => void load(), { immediate: true })

  return { items, total, page, pageCount, query, gapsOnly, loading, error, reload: load }
}
