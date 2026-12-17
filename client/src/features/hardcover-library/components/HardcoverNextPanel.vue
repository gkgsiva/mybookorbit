<script setup lang="ts">
import { computed } from 'vue'
import { Loader2 } from '@lucide/vue'
import type { HardcoverNextBook } from '@bookorbit/types'
import { useHardcoverNext } from '../composables/useHardcoverNext'
import { bookByline } from '../lib/format'

const REASONS: Record<HardcoverNextBook['reason'], string> = {
  reading: 'Reading',
  series: 'Next in series',
  want_to_read: 'Want to read',
}

const props = defineProps<{ libraryId: number }>()

const libraryId = computed(() => props.libraryId)
const { items, loading, error } = useHardcoverNext(libraryId)
</script>

<template>
  <div>
    <p v-if="error" class="px-4 py-3 text-sm text-destructive">{{ error }}</p>
    <p v-else-if="loading && items.length === 0" class="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
      <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> Loading
    </p>
    <p v-else-if="items.length === 0" class="px-4 py-6 text-sm text-muted-foreground">
      Nothing yet. Books you are reading, the next book of series you started, and your Want to read shelf show here after a sync.
    </p>
    <ul v-else class="divide-y divide-border">
      <li v-for="book in items" :key="book.bookId" class="flex items-center gap-3 px-4 py-2.5">
        <div class="min-w-0 flex-1">
          <RouterLink
            :to="{ name: 'book-detail', params: { bookId: book.bookId } }"
            class="block truncate text-sm font-medium text-foreground hover:underline"
          >
            {{ book.title }}
          </RouterLink>
          <p class="truncate text-xs text-muted-foreground">{{ bookByline(book) }}</p>
        </div>
        <span v-if="!book.hasFile" class="shrink-0 text-xs text-muted-foreground">No file yet</span>
        <span class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">{{ REASONS[book.reason] }}</span>
      </li>
    </ul>
  </div>
</template>
