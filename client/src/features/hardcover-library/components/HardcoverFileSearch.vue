<script setup lang="ts">
import { ref } from 'vue'
import { watchDebounced } from '@vueuse/core'
import { Search } from '@lucide/vue'
import type { HardcoverBucketFile } from '@bookorbit/types'
import { searchBucketFiles } from '../api/hardcover-library.api'
import { formatSize } from '../lib/format'

const props = defineProps<{
  libraryId: number
  initialQuery: string
  actionLabel: string
}>()

const emit = defineEmits<{
  pick: [objectKey: string]
}>()

const query = ref(props.initialQuery)
const searching = ref(false)
const results = ref<HardcoverBucketFile[]>([])
const searchError = ref<string | null>(null)

function handlePick(key: string): void {
  emit('pick', key)
}

watchDebounced(
  query,
  async () => {
    if (query.value.trim().length < 2) {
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
  { debounce: 300, immediate: true },
)
</script>

<template>
  <div class="space-y-1.5 rounded-md border border-border p-2">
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
          <span class="block truncate text-[11px] text-muted-foreground">{{ file.folder || 'bucket root' }} · {{ formatSize(file.sizeBytes) }}</span>
        </span>
        <button
          type="button"
          class="h-7 shrink-0 rounded-md border border-input px-2.5 text-xs font-medium hover:bg-muted"
          @click="handlePick(file.key)"
        >
          {{ actionLabel }}
        </button>
      </li>
    </ul>
  </div>
</template>
