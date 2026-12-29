import { computed, onUnmounted, ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { getCachedBooks, getCachedCollection, getCachedThumbnails, type CachedBook, type CachedCollection } from '../lib/library-cache'
import { useKeptFiles } from './useKeptFiles'
import { useLibraryCache } from './useLibraryCache'

const PAGE_SIZE = 60

/** One collection from the device copy, a part at a time so that a long one does not draw every book. */
export function useOfflineShelf(collectionId: MaybeRefOrGetter<number>) {
  const { keptFile } = useKeptFiles()
  const { revision } = useLibraryCache()
  const collection = shallowRef<CachedCollection | null>(null)
  const books = shallowRef<CachedBook[]>([])
  const loading = ref(true)
  const keptOnly = ref(false)
  const limit = ref(PAGE_SIZE)
  const thumbnails = shallowRef<ReadonlyMap<number, string>>(new Map())

  const keptCount = computed(() => books.value.filter((book) => keptFile(book.files)).length)
  const matching = computed(() => (keptOnly.value ? books.value.filter((book) => keptFile(book.files)) : books.value))
  const shown = computed(() => matching.value.slice(0, limit.value))
  const hasMore = computed(() => matching.value.length > shown.value.length)

  function releaseThumbnails(): void {
    for (const url of thumbnails.value.values()) URL.revokeObjectURL(url)
    thumbnails.value = new Map()
  }

  let generation = 0
  async function load(): Promise<void> {
    const current = ++generation
    const id = toValue(collectionId)
    const nextCollection = await getCachedCollection(id)
    const nextBooks = await getCachedBooks(nextCollection?.bookIds ?? [])
    if (current !== generation) return
    collection.value = nextCollection
    books.value = nextBooks
    loading.value = false
  }

  async function loadThumbnails(): Promise<void> {
    const current = generation
    const missing = shown.value.map((book) => book.id).filter((id) => !thumbnails.value.has(id))
    const loaded = await getCachedThumbnails(missing)
    if (current !== generation || loaded.length === 0) return
    const next = new Map(thumbnails.value)
    for (const { bookId, image } of loaded) if (!next.has(bookId)) next.set(bookId, URL.createObjectURL(image))
    thumbnails.value = next
  }

  function showMore(): void {
    limit.value += PAGE_SIZE
  }

  function showKeptOnly(value: boolean): void {
    keptOnly.value = value
    limit.value = PAGE_SIZE
  }

  watch(
    () => toValue(collectionId),
    () => {
      loading.value = true
      limit.value = PAGE_SIZE
      releaseThumbnails()
      void load()
    },
    { immediate: true },
  )
  watch(revision, () => void load())
  watch(shown, () => void loadThumbnails())
  onUnmounted(() => {
    generation++
    releaseThumbnails()
  })

  return { collection, books, shown, hasMore, keptOnly, keptCount, loading, thumbnails, showMore, showKeptOnly }
}
