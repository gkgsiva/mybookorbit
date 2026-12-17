<script setup lang="ts">
import { computed, ref } from 'vue'
import { CircleCheck, Download, Loader2, Search, TriangleAlert } from '@lucide/vue'
import { useIrcDownload } from '../composables/useIrcDownload'
import { formatSize } from '../lib/format'

const SHOWN = 8

const props = defineProps<{
  libraryId: number
  bookId: number
  initialQuery: string
}>()

const emit = defineEmits<{
  downloaded: []
}>()

const query = ref(props.initialQuery)
const showAll = ref(false)
const { search, download, error, startSearch, startDownload } = useIrcDownload(
  () => props.libraryId,
  () => props.bookId,
  handleDownloaded,
)

const searching = computed(() => search.value !== null && (search.value.state === 'queued' || search.value.state === 'running'))
const downloading = computed(() => download.value !== null && (download.value.state === 'queued' || download.value.state === 'running'))
const results = computed(() => search.value?.results ?? null)
const shown = computed(() => (showAll.value ? results.value : results.value?.slice(0, SHOWN)) ?? [])
const hiddenCount = computed(() => (results.value?.length ?? 0) - shown.value.length)
const progress = computed(() => {
  const job = download.value
  if (!job || job.size <= 0) return null
  return Math.min(100, Math.round((job.received / job.size) * 100))
})

function handleDownloaded(): void {
  emit('downloaded')
}

async function handleSearch(): Promise<void> {
  showAll.value = false
  await startSearch(query.value)
}

async function handleDownload(index: number): Promise<void> {
  await startDownload(index)
}

function handleShowAll(): void {
  showAll.value = true
}
</script>

<template>
  <div class="space-y-2 rounded-md border border-border p-2.5">
    <form class="flex gap-2" @submit.prevent="handleSearch">
      <input
        v-model="query"
        type="search"
        aria-label="Search IRC for"
        class="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
      />
      <button
        type="submit"
        class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        :disabled="searching || downloading || !query.trim()"
      >
        <Search :size="13" aria-hidden="true" /> Search IRC
      </button>
    </form>

    <p v-if="error" class="flex items-start gap-1.5 text-xs text-destructive">
      <TriangleAlert :size="13" class="mt-px shrink-0" aria-hidden="true" /> {{ error }}
    </p>

    <p
      v-if="search && search.state !== 'done'"
      class="flex items-start gap-1.5 text-xs"
      :class="search.state === 'error' ? 'text-destructive' : 'text-muted-foreground'"
    >
      <Loader2 v-if="searching" class="mt-px size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
      <TriangleAlert v-else :size="13" class="mt-px shrink-0" aria-hidden="true" />
      {{ search.status }}
    </p>

    <div v-if="download" class="space-y-1 rounded-md bg-muted/50 px-2.5 py-2 text-xs">
      <p class="flex items-start gap-1.5" :class="download.state === 'error' ? 'text-destructive' : 'text-foreground'">
        <Loader2 v-if="downloading" class="mt-px size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
        <CircleCheck v-else-if="download.state === 'done'" :size="13" class="mt-px shrink-0 text-primary" aria-hidden="true" />
        <TriangleAlert v-else :size="13" class="mt-px shrink-0" aria-hidden="true" />
        <span class="min-w-0 break-words">{{ download.status }}</span>
      </p>
      <div
        v-if="downloading && progress !== null"
        class="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        :aria-valuenow="progress"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div class="h-full bg-primary" :style="{ width: `${progress}%` }" />
      </div>
    </div>

    <template v-if="results && !(download && download.state === 'done')">
      <p v-if="results.length === 0" class="text-xs text-muted-foreground">{{ search?.status || 'Nothing on IRC looks like this book.' }}</p>
      <ul v-else class="space-y-1">
        <li v-for="(result, i) in shown" :key="result.index" class="flex items-start gap-2 rounded-md bg-muted/50 px-2.5 py-1.5">
          <span class="min-w-0 flex-1">
            <span class="block break-words text-xs text-foreground">
              <span v-if="i === 0 && search?.bestSure" class="mr-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-primary"
                >Best</span
              >
              {{ result.title }}
            </span>
            <span class="block truncate text-[11px] text-muted-foreground">
              {{ result.bot }}<template v-if="result.bytes"> · {{ formatSize(result.bytes) }}</template
              ><template v-if="result.why.length"> · {{ result.why.join(', ') }}</template>
            </span>
            <span v-if="result.warn.length" class="block text-[11px] text-destructive">{{ result.warn.join(', ') }}</span>
          </span>
          <button
            type="button"
            class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-input px-2.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
            :disabled="downloading"
            @click="handleDownload(result.index)"
          >
            <Download :size="13" aria-hidden="true" /> Download
          </button>
        </li>
      </ul>
      <button v-if="hiddenCount > 0" type="button" class="text-xs font-medium text-primary hover:underline" @click="handleShowAll">
        Show {{ hiddenCount }} more
      </button>
    </template>
  </div>
</template>
