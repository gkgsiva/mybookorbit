<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { BookOpen, Loader2 } from '@lucide/vue'
import { formatBytes } from '@/lib/formatting'
import OfflineCover from '../components/OfflineCover.vue'
import OfflinePageShell from '../components/OfflinePageShell.vue'
import { useOfflineBookPage } from '../composables/useOfflineBookPage'
import type { OfflineBook } from '../lib/offline-books'

const props = defineProps<{ bookId: number }>()

const { t } = useI18n()
const router = useRouter()
const { details, kept, title, authors, found, percentage, coverUrl, loading } = useOfflineBookPage(() => props.bookId)

const backRoute = { name: 'offline-books' }
const fullPage = computed(() => ({ name: 'book-detail', params: { bookId: props.bookId } }))
const shownTitle = computed(() => title.value ?? t('offlineReading.bookFallback', { id: props.bookId }))

const facts = computed(() => {
  const book = details.value
  if (!book) return []
  const series = book.seriesName && (book.seriesIndex == null ? book.seriesName : `${book.seriesName} #${book.seriesIndex}`)
  const formats = [...new Set(book.files.flatMap((file) => (file.format ? [file.format.toUpperCase()] : [])))].join(', ')
  return [
    { key: 'series', label: t('offlineReading.library.series'), value: series },
    { key: 'published', label: t('offlineReading.library.published'), value: [book.publisher, book.publishedYear].filter(Boolean).join(', ') },
    { key: 'pages', label: t('offlineReading.library.pages'), value: book.pageCount },
    { key: 'genres', label: t('offlineReading.library.genres'), value: book.genres.join(', ') },
    { key: 'formats', label: t('offlineReading.library.formats'), value: formats || t('book.card.noFileAttached') },
  ].filter((fact) => fact.value)
})

function openFile(file: OfflineBook): void {
  void router.push({ name: 'reader', params: { bookId: file.bookId, fileId: file.fileId }, query: { format: file.format } })
}
</script>

<template>
  <OfflinePageShell :back="backRoute" :full-page="fullPage">
    <p v-if="loading" class="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> {{ t('common.loading') }}
    </p>
    <p v-else-if="!found" class="py-6 text-sm text-muted-foreground">{{ t('offlineReading.library.bookMissing') }}</p>
    <div v-else class="flex flex-col gap-5 sm:flex-row">
      <OfflineCover :title="shownTitle" :authors="authors" :url="coverUrl" class="w-36 self-start" />
      <div class="min-w-0 flex-1 space-y-4">
        <div>
          <h1 class="text-xl font-semibold wrap-break-word text-foreground">{{ shownTitle }}</h1>
          <p v-if="details?.subtitle" class="text-sm text-muted-foreground">{{ details.subtitle }}</p>
          <p class="text-sm text-muted-foreground">{{ authors.join(', ') }}</p>
          <p v-if="percentage" class="mt-1 text-sm text-muted-foreground tabular-nums">
            {{ t('offlineReading.page.percentRead', { percent: Math.round(percentage) }) }}
          </p>
        </div>
        <div v-if="kept.length > 0" class="flex flex-wrap gap-2">
          <button
            v-for="file in kept"
            :key="file.fileId"
            type="button"
            class="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            data-testid="offline-book-read"
            @click="openFile(file)"
          >
            <BookOpen class="size-4" aria-hidden="true" />
            {{ t('offlineReading.library.readFormat', { format: file.format.toUpperCase(), size: formatBytes(file.sizeBytes) }) }}
          </button>
        </div>
        <p v-else class="rounded-md border border-border bg-muted px-3 py-2 text-sm text-foreground">
          {{ details?.files.length === 0 ? t('offlineReading.library.noFileHint') : t('offlineReading.library.notOnDeviceHint') }}
        </p>
        <dl v-if="facts.length > 0" class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          <template v-for="fact in facts" :key="fact.key">
            <dt class="text-muted-foreground">{{ fact.label }}</dt>
            <dd class="wrap-break-word text-foreground">{{ fact.value }}</dd>
          </template>
        </dl>
      </div>
    </div>
  </OfflinePageShell>
</template>
