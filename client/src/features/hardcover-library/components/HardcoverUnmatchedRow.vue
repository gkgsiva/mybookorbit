<script setup lang="ts">
import { computed, ref } from 'vue'
import { Download, ExternalLink, FileSearch, Link2, Loader2, TriangleAlert } from '@lucide/vue'
import type { HardcoverUnmatchedBook } from '@bookorbit/types'
import { bookByline, formatSize } from '../lib/format'
import HardcoverBucketBrowser from './HardcoverBucketBrowser.vue'
import HardcoverFileSearch from './HardcoverFileSearch.vue'
import HardcoverIrcPanel from './HardcoverIrcPanel.vue'

const props = defineProps<{
  libraryId: number
  book: HardcoverUnmatchedBook
  pending: boolean
  ircEnabled?: boolean
  scurryUrl?: string | null
  bucketPrefix?: string
}>()

const emit = defineEmits<{
  match: [objectKey: string]
  downloaded: []
}>()

const searchOpen = ref(false)
const ircOpen = ref(false)
const searchMode = ref<'browse' | 'search'>('browse')
const byline = computed(() => bookByline(props.book))
const initialQuery = computed(() => props.book.title.split(':')[0] ?? props.book.title)
const searchQuery = computed(() => [props.book.authors[0] ?? '', props.book.title.replace(/\s*\([^()]*\)/g, '')].join(' ').trim())
const scurryLink = computed(() => (props.scurryUrl ? `${props.scurryUrl}/?q=${encodeURIComponent(searchQuery.value)}` : null))

function toggleSearch(): void {
  searchOpen.value = !searchOpen.value
}

function showBrowse(): void {
  searchMode.value = 'browse'
}

function showSearch(): void {
  searchMode.value = 'search'
}

function toggleIrc(): void {
  ircOpen.value = !ircOpen.value
}

function handleDownloaded(): void {
  emit('downloaded')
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
      <template v-else>
        <button
          v-if="ircEnabled"
          type="button"
          class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2.5 text-xs font-medium text-foreground hover:bg-muted"
          :aria-expanded="ircOpen"
          data-testid="irc-toggle"
          @click="toggleIrc"
        >
          <Download :size="13" aria-hidden="true" /> Get from IRC
        </button>
        <a
          v-if="scurryLink"
          :href="scurryLink"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2.5 text-xs font-medium text-foreground hover:bg-muted"
          title="Search MyAnonamouse for this book in scurry"
          data-testid="scurry-link"
        >
          <ExternalLink :size="13" aria-hidden="true" /> Open in scurry
        </a>
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2.5 text-xs font-medium text-foreground hover:bg-muted"
          :aria-expanded="searchOpen"
          data-testid="file-toggle"
          @click="toggleSearch"
        >
          <FileSearch :size="13" aria-hidden="true" /> Choose file
        </button>
      </template>
    </div>

    <p v-if="book.matchError" class="flex items-start gap-1.5 text-xs text-destructive">
      <TriangleAlert :size="13" class="mt-px shrink-0" aria-hidden="true" /> Last match failed: {{ book.matchError }}
    </p>

    <ul v-if="book.suggestions.length > 0 && !pending" class="space-y-1">
      <li v-for="file in book.suggestions" :key="file.key" class="flex items-center gap-2 rounded-md bg-muted/50 px-2.5 py-1.5">
        <span
          class="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
          :class="file.fromLibraryApp || file.score >= 90 ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'"
          :title="file.fromLibraryApp ? 'This file is linked to this exact Hardcover book' : 'How well the file name fits the title and author'"
        >
          {{ file.fromLibraryApp ? 'Best match' : file.score }}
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

    <HardcoverIrcPanel
      v-if="ircEnabled && ircOpen && !pending"
      :library-id="libraryId"
      :book-id="book.bookId"
      :initial-query="searchQuery"
      @downloaded="handleDownloaded"
    />

    <div v-if="searchOpen && !pending" class="space-y-1.5">
      <div class="flex gap-1 text-xs" role="tablist" aria-label="How to find the file">
        <button
          type="button"
          role="tab"
          class="rounded-md px-2 py-1 font-medium"
          :class="searchMode === 'browse' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'"
          :aria-selected="searchMode === 'browse'"
          @click="showBrowse"
        >
          Browse bucket
        </button>
        <button
          type="button"
          role="tab"
          class="rounded-md px-2 py-1 font-medium"
          :class="searchMode === 'search' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'"
          :aria-selected="searchMode === 'search'"
          @click="showSearch"
        >
          Search by name
        </button>
      </div>
      <HardcoverBucketBrowser
        v-if="searchMode === 'browse'"
        :library-id="libraryId"
        :start-prefix="bucketPrefix ?? ''"
        action-label="Match"
        @pick="handleMatch"
      />
      <HardcoverFileSearch v-else :library-id="libraryId" :initial-query="initialQuery" action-label="Match" @pick="handleMatch" />
    </div>
  </li>
</template>
