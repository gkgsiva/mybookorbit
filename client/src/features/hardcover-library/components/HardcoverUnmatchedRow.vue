<script setup lang="ts">
import { computed, ref } from 'vue'
import { watchDebounced } from '@vueuse/core'
import { FileSearch, Link2, Loader2, Search, TriangleAlert } from '@lucide/vue'
import type { HardcoverBucketFile, HardcoverUnmatchedBook } from '@bookorbit/types'
import { searchBucketFiles } from '../api/hardcover-library.api'

const props = defineProps<{
  libraryId: number
  book: HardcoverUnmatchedBook
  pending: boolean
}>()

const emit = defineEmits<{
  match: [objectKey: string]
}>()

const searching = ref(false)
const searchOpen = ref(false)
const query = ref('')
const results = ref<HardcoverBucketFile[]>([])
const searchError = ref<string | null>(null)

const byline = computed(() => {
  const parts = [props.book.authors.join(', ')]
  if (props.book.seriesName) parts.push(props.book.seriesPosition ? `${props.book.seriesName} #${props.book.seriesPosition}` : props.book.seriesName)
  return parts.filter(Boolean).join(' · ')
})

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function toggleSearch(): void {
  searchOpen.value = !searchOpen.value
  if (searchOpen.value && !query.value) query.value = props.book.title.split(':')[0] ?? props.book.title
}

function handleMatch(key: string): void {
  emit('match', key)
}

watchDebounced(
  [query, searchOpen],
  async () => {
    if (!searchOpen.value || query.value.trim().length < 2) {
      results.value = []
      return
    }
    searching.value = true
    searchError.value = null
    try {
      results.value = await searchBucketFiles(props.libraryId, query.value)
    } catch (err) {
      searchError.value = err instanceof Error ? err.message : String(err)
    } finally {
      searching.value = false
    }
  },
  { debounce: 300 },
)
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

    <div v-if="searchOpen && !pending" class="space-y-1.5 rounded-md border border-border p-2">
      <label class="relative block">
        <Search :size="14" class="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          v-model="query"
          type="search"
          class="h-8 w-full rounded-md border border-input bg-background ps-8 pe-2 text-sm"
          placeholder="Search bucket files"
        />
      </label>
      <p v-if="searching" class="text-xs text-muted-foreground">Searching</p>
      <p v-else-if="searchError" class="text-xs text-destructive">{{ searchError }}</p>
      <p v-else-if="query.trim().length >= 2 && results.length === 0" class="text-xs text-muted-foreground">No files match</p>
      <ul class="max-h-56 space-y-1 overflow-y-auto">
        <li v-for="file in results" :key="file.key" class="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-muted/60">
          <span class="min-w-0 flex-1">
            <span class="block truncate text-xs text-foreground" :title="file.key">{{ file.name }}</span>
            <span class="block truncate text-[11px] text-muted-foreground"
              >{{ file.folder || 'bucket root' }} · {{ formatSize(file.sizeBytes) }}</span
            >
          </span>
          <button
            type="button"
            class="h-7 shrink-0 rounded-md border border-input px-2.5 text-xs font-medium hover:bg-muted"
            @click="handleMatch(file.key)"
          >
            Match
          </button>
        </li>
      </ul>
    </div>
  </li>
</template>
