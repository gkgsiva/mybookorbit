<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BookQuery, BooksPage, LibraryStats } from '@bookorbit/types'
import BookCoverCard from '@/features/book/components/BookCoverCard.vue'
import CreateBooksLink from '@/features/book-sources/components/CreateBooksLink.vue'
import MatchFilesLink from '@/features/book-sources/components/MatchFilesLink.vue'
import { api } from '@/lib/api'

const props = defineProps<{ libraryId: number; stats: LibraryStats }>()
const { t } = useI18n()
const recentBooks = ref<BooksPage['items']>([])
const recentLoading = ref(false)
const recentError = ref(false)
let recentRequest = 0

const summaryItems = computed(() => {
  const { totalKnownBooks, booksWithFiles, metadataOnlyBooks, missingPhysicalFileBooks } = props.stats
  if (totalKnownBooks === undefined || booksWithFiles === undefined || metadataOnlyBooks === undefined || missingPhysicalFileBooks === undefined) {
    return []
  }
  return [
    { key: 'total', text: t('collection.libraryPanel.bookCount', { count: totalKnownBooks }) },
    { key: 'withFiles', text: t('collection.libraryPanel.withFiles', { count: booksWithFiles }) },
    { key: 'metadataOnly', text: t('collection.libraryPanel.metadataOnly', { count: metadataOnlyBooks }) },
    { key: 'missing', text: t('collection.libraryPanel.missingFiles', { count: missingPhysicalFileBooks }) },
  ]
})

async function loadRecentBooks() {
  const request = ++recentRequest
  recentBooks.value = []
  recentLoading.value = true
  recentError.value = false
  const query: BookQuery = {
    sort: [
      { field: 'addedAt', dir: 'desc' },
      { field: 'title', dir: 'asc' },
    ],
    pagination: { page: 0, size: 5 },
    collapseLinked: true,
  }
  try {
    const response = await api(`/api/v1/libraries/${props.libraryId}/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
    })
    if (!response.ok) throw new Error('Failed to load recent books')
    const result = (await response.json()) as BooksPage
    if (request === recentRequest) recentBooks.value = result.items
  } catch {
    if (request === recentRequest) {
      recentBooks.value = []
      recentError.value = true
    }
  } finally {
    if (request === recentRequest) recentLoading.value = false
  }
}

function retryRecentBooks() {
  void loadRecentBooks()
}

watch(
  () => [props.libraryId, props.stats.totalKnownBooks],
  () => void loadRecentBooks(),
  { immediate: true },
)
</script>

<template>
  <section v-if="summaryItems.length" class="mx-4 mt-4 rounded-lg border border-border bg-card p-4 md:mx-6" :aria-label="t('views.library.title')">
    <h2 class="text-sm font-semibold text-foreground">{{ t('views.library.title') }}</h2>
    <ul class="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <li v-for="item in summaryItems" :key="item.key" class="min-w-0 rounded-md bg-muted/40 px-3 py-2 text-sm font-medium text-foreground">
        {{ item.text }}
      </li>
    </ul>
    <div class="flex flex-wrap gap-x-3">
      <CreateBooksLink :library-id="libraryId" />
      <MatchFilesLink v-if="stats.metadataOnlyBooks" :library-id="libraryId" />
    </div>
  </section>
  <section class="mx-4 mt-4 rounded-lg border border-border bg-card p-4 md:mx-6" :aria-label="t('views.library.summary.recentTitle')">
    <h2 class="text-sm font-semibold text-foreground">{{ t('views.library.summary.recentTitle') }}</h2>
    <p v-if="recentLoading && recentBooks.length === 0" class="mt-3 text-sm text-muted-foreground" role="status">
      {{ t('common.loading') }}
    </p>
    <div v-else-if="recentError" class="mt-3 flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
      <span>{{ t('views.library.summary.recentLoadFailed') }}</span>
      <button type="button" class="min-h-9 rounded-md border border-input px-3 text-foreground" @click="retryRecentBooks">
        {{ t('common.retry') }}
      </button>
    </div>
    <p v-else-if="recentBooks.length === 0" class="mt-3 text-sm text-muted-foreground">
      {{ t('views.library.summary.noRecentBooks') }}
    </p>
    <div v-else class="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-5">
      <BookCoverCard v-for="book in recentBooks" :key="book.id" :book="book" show-label />
    </div>
  </section>
</template>
