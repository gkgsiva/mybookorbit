<script setup lang="ts">
import { computed, ref } from 'vue'
import { FileSearch, Loader2, Unlink } from '@lucide/vue'
import type { HardcoverMatchedBook } from '@bookorbit/types'
import { bookByline } from '../lib/format'
import HardcoverFileSearch from './HardcoverFileSearch.vue'

const props = defineProps<{
  libraryId: number
  book: HardcoverMatchedBook
  pending: boolean
}>()

const emit = defineEmits<{
  change: [objectKey: string]
  unmatch: []
}>()

const searchOpen = ref(false)
const confirming = ref(false)
const byline = computed(() => bookByline(props.book))
const fileName = computed(() => props.book.objectKey?.split('/').at(-1) ?? null)
const folder = computed(() => props.book.objectKey?.split('/').slice(0, -1).join('/') || 'bucket root')
const initialQuery = computed(() => props.book.title.split(':')[0] ?? props.book.title)

function toggleSearch(): void {
  searchOpen.value = !searchOpen.value
  confirming.value = false
}

function askUnmatch(): void {
  confirming.value = true
  searchOpen.value = false
}

function cancelUnmatch(): void {
  confirming.value = false
}

function handleUnmatch(): void {
  confirming.value = false
  emit('unmatch')
}

function handleChange(key: string): void {
  searchOpen.value = false
  emit('change', key)
}
</script>

<template>
  <li class="space-y-2 px-4 py-3">
    <div class="flex flex-wrap items-start gap-2">
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium text-foreground">{{ book.title }}</p>
        <p class="truncate text-xs text-muted-foreground">{{ byline }}</p>
        <p v-if="fileName" class="truncate text-xs text-foreground" :title="book.objectKey ?? undefined">
          {{ fileName }} <span class="text-muted-foreground">· {{ folder }}</span>
        </p>
        <p v-else class="text-xs text-muted-foreground">Has a file that did not come from the bucket</p>
      </div>
      <span v-if="pending" class="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 class="size-3.5 motion-safe:animate-spin" aria-hidden="true" /> Working
      </span>
      <div v-else-if="confirming" class="flex items-center gap-1.5">
        <span class="text-xs text-muted-foreground">Unmatch? The file stays in the bucket.</span>
        <button
          type="button"
          class="h-7 rounded-md bg-destructive px-2.5 text-xs font-medium text-destructive-foreground hover:opacity-90"
          @click="handleUnmatch"
        >
          Unmatch
        </button>
        <button type="button" class="h-7 rounded-md border border-input px-2.5 text-xs font-medium hover:bg-muted" @click="cancelUnmatch">
          Cancel
        </button>
      </div>
      <div v-else class="flex items-center gap-1.5">
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2.5 text-xs font-medium text-foreground hover:bg-muted"
          :aria-expanded="searchOpen"
          @click="toggleSearch"
        >
          <FileSearch :size="13" aria-hidden="true" /> Change file
        </button>
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2.5 text-xs font-medium text-foreground hover:bg-muted"
          @click="askUnmatch"
        >
          <Unlink :size="13" aria-hidden="true" /> Unmatch
        </button>
      </div>
    </div>
    <HardcoverFileSearch
      v-if="searchOpen && !pending"
      :library-id="libraryId"
      :initial-query="initialQuery"
      action-label="Use this file"
      @pick="handleChange"
    />
  </li>
</template>
