import { ref, watch, type Ref } from 'vue'
import type { Collection } from '@bookorbit/types'
import { fetchAuthor } from '@/features/author/api/author'
import { fetchSeriesBooks } from '@/features/series/api/series'

async function fetchSourceName(collection: Collection): Promise<string | null> {
  if (collection.type === 'author' && collection.authorId !== null) return (await fetchAuthor(collection.authorId))?.name ?? null
  if (collection.type === 'series' && collection.seriesId !== null && collection.libraryId !== null) {
    const page = await fetchSeriesBooks(collection.seriesId, {
      page: 0,
      size: 1,
      sort: 'seriesIndex',
      order: 'asc',
      libraryId: collection.libraryId,
    })
    return page.seriesInfo?.name ?? null
  }
  return null
}

/** The author or series an author or series collection follows. The collection itself can be renamed, so its name does not say. */
export function useCollectionSourceName(collection: Ref<Collection | null | undefined>) {
  const sourceName = ref<string | null>(null)
  const sourceFailed = ref(false)
  let requestSequence = 0

  watch(
    () => [collection.value?.id, collection.value?.libraryId],
    async () => {
      const requestId = ++requestSequence
      sourceName.value = null
      sourceFailed.value = false
      const current = collection.value
      if (!current || current.type === 'custom') return
      try {
        const name = await fetchSourceName(current)
        if (requestId !== requestSequence) return
        sourceName.value = name
        sourceFailed.value = name === null
      } catch {
        if (requestId === requestSequence) sourceFailed.value = true
      }
    },
    { immediate: true },
  )

  return { sourceName, sourceFailed }
}
