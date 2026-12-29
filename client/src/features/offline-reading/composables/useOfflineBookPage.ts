import { computed, onUnmounted, ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { getCachedBooks, getCachedThumbnails, type CachedBook } from '../lib/library-cache'
import { listOfflineBooks, type OfflineBook } from '../lib/offline-books'
import { rememberedProgress } from '../lib/offline-progress'

/** What this device knows about one book: its copied details, its kept files, or both. */
export function useOfflineBookPage(bookId: MaybeRefOrGetter<number>) {
  const details = shallowRef<CachedBook | null>(null)
  const kept = shallowRef<OfflineBook[]>([])
  const percentage = ref<number | null>(null)
  const coverUrl = ref<string | null>(null)
  const loading = ref(true)

  const title = computed(() => details.value?.title ?? kept.value[0]?.title ?? null)
  const authors = computed(() => details.value?.authors ?? kept.value[0]?.authors ?? [])
  const found = computed(() => details.value !== null || kept.value.length > 0)

  function releaseCover(): void {
    if (coverUrl.value) URL.revokeObjectURL(coverUrl.value)
    coverUrl.value = null
  }

  let generation = 0
  async function load(): Promise<void> {
    const current = ++generation
    const id = toValue(bookId)
    loading.value = true
    const [[book], [thumbnail], all] = await Promise.all([getCachedBooks([id]), getCachedThumbnails([id]), listOfflineBooks()])
    const keptHere = all.filter((entry) => entry.bookId === id)
    const remembered = keptHere[0] ? await rememberedProgress(keptHere[0].fileId) : null
    if (current !== generation) return
    details.value = book ?? null
    kept.value = keptHere
    percentage.value = remembered?.percentage ?? book?.readingProgress ?? null
    releaseCover()
    const cover = keptHere[0]?.cover ?? thumbnail?.image
    if (cover) coverUrl.value = URL.createObjectURL(cover)
    loading.value = false
  }

  watch(
    () => toValue(bookId),
    () => void load(),
    { immediate: true },
  )
  onUnmounted(() => {
    generation++
    releaseCover()
  })

  return { details, kept, title, authors, found, percentage, coverUrl, loading }
}
