<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookOpen, CloudCheck } from '@lucide/vue'
import type { CachedBook } from '../lib/library-cache'
import OfflineCover from './OfflineCover.vue'

const props = defineProps<{
  book: CachedBook
  thumbnail: string | null
  /** The file kept on this device, when there is one. */
  keptFile: { id: number; format: string | null } | null
}>()

const { t } = useI18n()

const title = computed(() => props.book.title ?? t('offlineReading.bookFallback', { id: props.book.id }))
const series = computed(() => {
  const { seriesName, seriesIndex } = props.book
  if (!seriesName) return null
  return seriesIndex == null ? seriesName : `${seriesName} #${seriesIndex}`
})
const availability = computed(() => {
  if (props.keptFile) return null
  return props.book.files.length === 0 ? t('book.card.noFileAttached') : t('offlineReading.library.notOnDevice')
})
const bookRoute = computed(() => ({ name: 'offline-book', params: { bookId: props.book.id } }))
const readerRoute = computed(() =>
  props.keptFile
    ? { name: 'reader', params: { bookId: props.book.id, fileId: props.keptFile.id }, query: { format: props.keptFile.format ?? 'epub' } }
    : null,
)
</script>

<template>
  <li class="flex items-center gap-3 px-3 py-2.5" data-testid="offline-shelf-row">
    <RouterLink :to="bookRoute" class="flex min-w-0 flex-1 items-center gap-3 rounded-md outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
      <OfflineCover :title="title" :authors="book.authors" :url="thumbnail" class="w-11" :class="keptFile ? '' : 'opacity-60'" />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-sm font-medium text-foreground">{{ title }}</span>
        <span class="block truncate text-xs text-muted-foreground">{{ book.authors.join(', ') }}</span>
        <span v-if="series" class="block truncate text-xs text-muted-foreground">{{ series }}</span>
        <span v-if="keptFile" class="flex items-center gap-1 text-xs font-medium text-primary">
          <CloudCheck class="size-3.5 shrink-0" aria-hidden="true" /> {{ t('offlineReading.library.onDevice') }}
        </span>
        <span v-else class="block text-xs text-muted-foreground">{{ availability }}</span>
      </span>
    </RouterLink>
    <RouterLink
      v-if="readerRoute"
      :to="readerRoute"
      class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      :aria-label="t('offlineReading.library.readBook', { title })"
    >
      <BookOpen class="size-3.5" aria-hidden="true" /> {{ t('offlineReading.page.read') }}
    </RouterLink>
  </li>
</template>
