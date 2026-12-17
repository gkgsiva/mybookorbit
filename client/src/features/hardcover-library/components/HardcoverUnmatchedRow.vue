<script setup lang="ts">
import { computed, ref } from 'vue'
import { FileSearch, Link2, Loader2, TriangleAlert } from '@lucide/vue'
import type { HardcoverUnmatchedBook } from '@bookorbit/types'
import { bookByline, formatSize } from '../lib/format'
import HardcoverFileSearch from './HardcoverFileSearch.vue'

const props = defineProps<{
  libraryId: number
  book: HardcoverUnmatchedBook
  pending: boolean
}>()

const emit = defineEmits<{
  match: [objectKey: string]
}>()

const searchOpen = ref(false)
const byline = computed(() => bookByline(props.book))
const initialQuery = computed(() => props.book.title.split(':')[0] ?? props.book.title)

function toggleSearch(): void {
  searchOpen.value = !searchOpen.value
}

function handleMatch(key: string): void {
  emit('match', key)
}
</script>

<template>
  <li class="space-y-2 px-4 py-3">
    <div class="flex flex-wrap items-start gap-2">
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium text-foreground">{{ book.title }}</p>
        <p class="truncate text-xs text-muted-foreground">{{ byline }}</p>
      </div>
      <span v-if="pending" class="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 class="size-3.5 motion-safe:animate-spin" aria-hidden="true" /> Matching
      </span>
      <button
        v-else
        type="button"
        class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2.5 text-xs font-medium text-foreground hover:bg-muted"
        :aria-expanded="searchOpen"
        @click="toggleSearch"
      >
        <FileSearch :size="13" aria-hidden="true" /> Choose file
      </button>
    </div>

    <p v-if="book.matchError" class="flex items-start gap-1.5 text-xs text-destructive">
      <TriangleAlert :size="13" class="mt-px shrink-0" aria-hidden="true" /> Last match failed: {{ book.matchError }}
    </p>

    <ul v-if="book.suggestions.length > 0 && !pending" class="space-y-1">
      <li v-for="file in book.suggestions" :key="file.key" class="flex items-center gap-2 rounded-md bg-muted/50 px-2.5 py-1.5">
        <span
          class="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
          :class="file.score >= 90 ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'"
        >
          {{ file.score }}
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-xs text-foreground" :title="file.key">{{ file.name }}</span>
          <span class="block truncate text-[11px] text-muted-foreground">{{ file.folder || 'bucket root' }} · {{ formatSize(file.sizeBytes) }}</span>
        </span>
        <button
          type="button"
          class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90"
          @click="handleMatch(file.key)"
        >
          <Link2 :size="13" aria-hidden="true" /> Match
        </button>
      </li>
    </ul>
    <p v-else-if="!pending && !searchOpen" class="text-xs text-muted-foreground">No file in the bucket looks like this book.</p>

    <HardcoverFileSearch
      v-if="searchOpen && !pending"
      :library-id="libraryId"
      :initial-query="initialQuery"
      action-label="Match"
      @pick="handleMatch"
    />
  </li>
</template>
