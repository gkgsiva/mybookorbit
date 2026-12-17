import { computed, ref, watch, type Ref } from 'vue'
import type { HardcoverSeriesLink, HardcoverSeriesLinkFilter, UpdateHardcoverSeriesLinkPayload } from '@bookorbit/types'
import { fetchSeriesLinks, updateSeriesLink } from '../api/hardcover-library.api'

export const SERIES_LINKS_PAGE_SIZE = 20

/** One page of the library's BookOrbit series with their Hardcover series and how their missing volumes are handled. */
export function useHardcoverSeriesLinks(libraryId: Ref<number>) {
  const items = ref<HardcoverSeriesLink[]>([])
  const total = ref(0)
  const page = ref(1)
  const query = ref('')
  const filter = ref<HardcoverSeriesLinkFilter>('gaps')
  const loading = ref(false)
  const savingId = ref<number | null>(null)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  const pageCount = computed(() => Math.max(1, Math.ceil(total.value / SERIES_LINKS_PAGE_SIZE)))

  async function load(): Promise<void> {
    loading.value = true
    try {
      const result = await fetchSeriesLinks(libraryId.value, page.value, SERIES_LINKS_PAGE_SIZE, query.value, filter.value)
      items.value = result.items
      total.value = result.total
      error.value = null
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loading.value = false
    }
  }

  async function save(seriesId: number, payload: UpdateHardcoverSeriesLinkPayload): Promise<boolean> {
    savingId.value = seriesId
    try {
      await updateSeriesLink(libraryId.value, seriesId, payload)
      notice.value = 'Saved. The library is syncing to add or remove the missing volumes.'
      error.value = null
      await load()
      return true
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
      return false
    } finally {
      savingId.value = null
    }
  }

  watch([query, filter], () => {
    if (page.value === 1) void load()
    else page.value = 1
  })
  watch([libraryId, page], () => void load(), { immediate: true })

  return { items, total, page, pageCount, query, filter, loading, savingId, error, notice, save, reload: load }
}
