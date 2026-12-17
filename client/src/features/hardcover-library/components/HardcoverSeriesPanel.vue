<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { refDebounced } from '@vueuse/core'
import { Check, ChevronLeft, ChevronRight, Loader2, Search } from '@lucide/vue'
import type { HardcoverSeriesBook } from '@bookorbit/types'
import { formatNumber } from '@/i18n/formatters'
import { useHardcoverSeries } from '../composables/useHardcoverSeries'

const READ = 3

const props = defineProps<{ libraryId: number }>()

const libraryId = computed(() => props.libraryId)
const { items, total, page, pageCount, query, gapsOnly, loading, error } = useHardcoverSeries(libraryId)

const search = ref('')
const debounced = refDebounced(search, 300)
watch(debounced, (value) => (query.value = value))

function chipClass(book: HardcoverSeriesBook): string {
  return book.hasFile ? 'bg-primary/15 text-primary' : 'border border-dashed border-border text-muted-foreground'
}

function chipTitle(book: HardcoverSeriesBook): string {
  const parts = [book.title, book.hasFile ? 'has a file' : 'no file yet']
  if (book.hardcoverStatus === READ) parts.push('read')
  return parts.join(' · ')
}

function positionLabel(position: number): string {
  return Number.isInteger(position) ? String(position) : position.toFixed(1)
}

function prevPage(): void {
  if (page.value > 1) page.value -= 1
}

function nextPage(): void {
  if (page.value < pageCount.value) page.value += 1
}
</script>

<template>
  <div>
    <div class="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2">
      <label class="relative block min-w-0 flex-1">
        <Search :size="14" class="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          v-model="search"
          type="search"
          class="h-8 w-full rounded-md border border-input bg-background ps-8 pe-2 text-sm"
          placeholder="Filter series"
        />
      </label>
      <label class="flex items-center gap-2 text-sm text-foreground">
        <input v-model="gapsOnly" type="checkbox" class="size-4 accent-primary" /> Only series with missing books
      </label>
    </div>
    <p class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2 text-xs text-muted-foreground">
      <span class="inline-flex items-center gap-1"><span class="inline-block size-3 rounded bg-primary/15" /> has a file</span>
      <span class="inline-flex items-center gap-1"><span class="inline-block size-3 rounded border border-dashed border-border" /> missing</span>
      <span class="inline-flex items-center gap-1"><Check :size="12" aria-hidden="true" /> read on Hardcover</span>
    </p>
    <p v-if="error" class="px-4 py-3 text-sm text-destructive">{{ error }}</p>
    <p v-else-if="loading && items.length === 0" class="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
      <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> Loading series
    </p>
    <p v-else-if="items.length === 0" class="px-4 py-6 text-sm text-muted-foreground">
      {{ gapsOnly ? 'Every series is complete.' : 'No series yet. Turn on followed series or series you read in Settings.' }}
    </p>
    <ul v-else class="divide-y divide-border">
      <li v-for="series in items" :key="series.shelfId" class="space-y-2 px-4 py-3">
        <div class="flex flex-wrap items-baseline gap-2">
          <p class="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{{ series.name }}</p>
          <p class="text-xs text-muted-foreground tabular-nums">
            {{ series.owned }} of {{ series.books.length }} with a file · {{ series.read }} read
          </p>
        </div>
        <ol class="flex flex-wrap gap-1.5">
          <li
            v-for="book in series.books"
            :key="book.hardcoverBookId"
            class="inline-flex h-7 min-w-7 items-center justify-center gap-0.5 rounded-md px-1.5 text-xs font-medium tabular-nums"
            :class="chipClass(book)"
            :title="chipTitle(book)"
          >
            <RouterLink
              v-if="book.bookId !== null"
              :to="{ name: 'book-detail', params: { bookId: book.bookId } }"
              class="inline-flex items-center gap-0.5"
            >
              {{ positionLabel(book.position) }}
              <Check v-if="book.hardcoverStatus === READ" :size="11" aria-label="read" />
            </RouterLink>
            <template v-else>{{ positionLabel(book.position) }}</template>
          </li>
        </ol>
      </li>
    </ul>
    <nav v-if="pageCount > 1" class="flex items-center justify-between border-t border-border px-4 py-2 text-sm" aria-label="Series pages">
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted disabled:opacity-40"
        :disabled="page <= 1"
        @click="prevPage"
      >
        <ChevronLeft :size="14" class="rtl:rotate-180" aria-hidden="true" /> Previous
      </button>
      <span class="text-muted-foreground tabular-nums">Page {{ page }} of {{ pageCount }} · {{ formatNumber(total) }} series</span>
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted disabled:opacity-40"
        :disabled="page >= pageCount"
        @click="nextPage"
      >
        Next <ChevronRight :size="14" class="rtl:rotate-180" aria-hidden="true" />
      </button>
    </nav>
  </div>
</template>
