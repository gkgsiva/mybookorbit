<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { BookOpen, CloudOff, Loader2, RefreshCw, Trash2 } from '@lucide/vue'
import { useOfflineBooks, type OfflineBookRow } from '../composables/useOfflineBooks'

const router = useRouter()
const { books, pending, loading, online, syncing, remove, syncNow } = useOfflineBooks()

const totalSize = computed(() => books.value.reduce((sum, book) => sum + book.sizeBytes, 0))

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function openBook(book: OfflineBookRow): void {
  void router.push({ name: 'reader', params: { bookId: book.bookId, fileId: book.fileId }, query: { format: book.format } })
}

function removeBook(book: OfflineBookRow): void {
  void remove(book.fileId)
}

function handleSync(): void {
  void syncNow()
}

function goHome(): void {
  void router.push('/')
}
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-4 px-4 py-6">
    <header class="flex flex-wrap items-center gap-3">
      <div class="min-w-0 flex-1">
        <h1 class="text-xl font-semibold text-foreground">Offline books</h1>
        <p class="text-sm text-muted-foreground">
          Books kept on this device. They open without a connection; your reading position syncs when you are back online.
        </p>
      </div>
      <button
        v-if="online"
        type="button"
        class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input px-3 text-sm hover:bg-muted"
        @click="goHome"
      >
        Back to library
      </button>
    </header>

    <p v-if="!online" class="flex items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm text-foreground" role="status">
      <CloudOff class="size-4 shrink-0" aria-hidden="true" /> You are offline. Only the books below can be read.
    </p>
    <div
      v-if="pending > 0"
      class="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-muted-foreground"
      role="status"
    >
      <span class="flex-1">{{ pending }} reading {{ pending === 1 ? 'position is' : 'positions are' }} waiting to sync.</span>
      <button
        type="button"
        class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2 text-xs text-foreground hover:bg-muted disabled:opacity-50"
        :disabled="!online || syncing"
        @click="handleSync"
      >
        <RefreshCw class="size-3.5" :class="syncing ? 'motion-safe:animate-spin' : ''" aria-hidden="true" /> Sync now
      </button>
    </div>

    <p v-if="loading" class="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> Loading
    </p>
    <p v-else-if="books.length === 0" class="py-6 text-sm text-muted-foreground">
      No books kept offline yet. Open a book and press the cloud button next to Download to keep it on this device.
    </p>
    <template v-else>
      <ul class="divide-y divide-border rounded-lg border border-border bg-card">
        <li v-for="book in books" :key="book.fileId" class="flex items-center gap-3 px-3 py-2.5">
          <img v-if="book.coverUrl" :src="book.coverUrl" alt="" class="h-16 w-11 shrink-0 rounded object-cover" />
          <div v-else class="h-16 w-11 shrink-0 rounded bg-muted" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-foreground">{{ book.title }}</p>
            <p class="truncate text-xs text-muted-foreground">{{ book.authors.join(', ') }}</p>
            <p class="text-xs text-muted-foreground tabular-nums">
              {{ book.format.toUpperCase() }} · {{ formatSize(book.sizeBytes) }} · {{ Math.round(book.percentage) }}% read
            </p>
          </div>
          <button
            type="button"
            class="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            @click="openBook(book)"
          >
            <BookOpen class="size-3.5" aria-hidden="true" /> Read
          </button>
          <button
            type="button"
            class="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            :aria-label="`Remove ${book.title} from this device`"
            @click="removeBook(book)"
          >
            <Trash2 class="size-4" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <p class="text-xs text-muted-foreground">
        {{ books.length }} {{ books.length === 1 ? 'book' : 'books' }} · {{ formatSize(totalSize) }} on this device
      </p>
    </template>
  </div>
</template>
