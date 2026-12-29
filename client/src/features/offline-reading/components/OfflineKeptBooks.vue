<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { BookOpen, Loader2, RefreshCw, Trash2 } from '@lucide/vue'
import { formatBytes } from '@/lib/formatting'
import OfflineCover from './OfflineCover.vue'
import { useOfflineBooks, type OfflineBookRow } from '../composables/useOfflineBooks'

const { t } = useI18n()
const router = useRouter()
const { books, pending, pendingMarks, loading, online, syncing, remove, syncNow } = useOfflineBooks()

const totalSize = computed(() => books.value.reduce((sum, book) => sum + book.sizeBytes, 0))

function openBook(book: OfflineBookRow): void {
  void router.push({ name: 'reader', params: { bookId: book.bookId, fileId: book.fileId }, query: { format: book.format } })
}

function removeBook(book: OfflineBookRow): void {
  void remove(book.fileId)
}

function handleSync(): void {
  void syncNow()
}
</script>

<template>
  <div class="space-y-4">
    <div
      v-if="pending + pendingMarks > 0"
      class="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-muted-foreground"
      role="status"
    >
      <div class="flex-1">
        <p v-if="pending > 0">{{ t('offlineReading.page.pending', { count: pending }) }}</p>
        <p v-if="pendingMarks > 0">{{ t('offlineReading.page.pendingMarks', { count: pendingMarks }) }}</p>
      </div>
      <button
        type="button"
        class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2 text-xs text-foreground hover:bg-muted disabled:opacity-50"
        :disabled="!online || syncing"
        @click="handleSync"
      >
        <RefreshCw class="size-3.5" :class="syncing ? 'motion-safe:animate-spin' : ''" aria-hidden="true" /> {{ t('offlineReading.page.sync') }}
      </button>
    </div>

    <p v-if="loading" class="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> {{ t('common.loading') }}
    </p>
    <p v-else-if="books.length === 0" class="py-6 text-sm text-muted-foreground">
      {{ t('offlineReading.page.empty') }}
    </p>
    <template v-else>
      <ul class="divide-y divide-border rounded-lg border border-border bg-card">
        <li v-for="book in books" :key="book.fileId" class="flex items-center gap-3 px-3 py-2.5">
          <OfflineCover class="w-11" :title="book.title" :authors="book.authors" :url="book.coverUrl" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-foreground">{{ book.title }}</p>
            <p class="truncate text-xs text-muted-foreground">{{ book.authors.join(', ') }}</p>
            <p class="text-xs text-muted-foreground tabular-nums">
              {{ book.format.toUpperCase() }} · {{ formatBytes(book.sizeBytes) }} ·
              {{ t('offlineReading.page.percentRead', { percent: Math.round(book.percentage) }) }}
            </p>
          </div>
          <button
            type="button"
            class="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            @click="openBook(book)"
          >
            <BookOpen class="size-3.5" aria-hidden="true" /> {{ t('offlineReading.page.read') }}
          </button>
          <button
            type="button"
            class="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            :aria-label="t('offlineReading.page.removeBook', { title: book.title })"
            @click="removeBook(book)"
          >
            <Trash2 class="size-4" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <p class="text-xs text-muted-foreground">
        {{ t('offlineReading.page.total', { count: books.length, size: formatBytes(totalSize) }) }}
      </p>
    </template>
  </div>
</template>
