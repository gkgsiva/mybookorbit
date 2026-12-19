<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { CloudDownload, Download, ExternalLink, FileSearch } from '@lucide/vue'
import type { HardcoverLibrarySummary } from '@bookorbit/types'
import { fetchHardcoverLibrary } from '../api/hardcover-library.api'
import { useToDownload } from '../composables/useToDownload'
import { downloadQuery, scurrySearchUrl } from '../lib/format'
import HardcoverDownloadHint from './HardcoverDownloadHint.vue'
import HardcoverIrcPanel from './HardcoverIrcPanel.vue'

const props = defineProps<{
  book: { id: number; libraryId: number | null; status?: string | null; title: string | null; authors: { name: string }[] }
}>()

const emit = defineEmits<{
  downloaded: []
}>()

const toDownload = useToDownload(() => props.book)
const summary = ref<HardcoverLibrarySummary | null>(null)
const ircOpen = ref(false)

const wanted = computed(() => ({ title: props.book.title ?? '', authors: props.book.authors.map((a) => a.name) }))
const query = computed(() => downloadQuery(wanted.value))
const scurryLink = computed(() => scurrySearchUrl(summary.value?.scurryUrl, wanted.value))
const libraryLink = computed(() => (props.book.libraryId != null ? { name: 'hardcover-library', params: { id: props.book.libraryId } } : null))

async function loadSummary(): Promise<void> {
  if (!toDownload.value || props.book.libraryId == null || summary.value?.libraryId === props.book.libraryId) return
  try {
    summary.value = await fetchHardcoverLibrary(props.book.libraryId)
  } catch {
    summary.value = null
  }
}

function toggleIrc(): void {
  ircOpen.value = !ircOpen.value
}

function handleDownloaded(): void {
  ircOpen.value = false
  emit('downloaded')
}

onMounted(loadSummary)
watch(toDownload, loadSummary)
watch(
  () => props.book.id,
  () => {
    ircOpen.value = false
  },
)
</script>

<template>
  <section v-if="toDownload" class="mb-6 space-y-3 rounded-md border border-primary/40 bg-primary/5 px-4 py-3" data-testid="hardcover-get-book">
    <div class="flex items-start gap-3">
      <CloudDownload class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <div class="min-w-0 flex-1">
        <p class="text-sm font-medium text-foreground">To download</p>
        <p class="mt-0.5 text-xs text-muted-foreground">This book is on your Hardcover shelves but has no file yet.</p>
      </div>
    </div>
    <div v-if="summary" class="flex flex-wrap gap-2">
      <button
        v-if="summary.ircEnabled"
        type="button"
        class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground hover:bg-muted"
        :aria-expanded="ircOpen"
        data-testid="irc-toggle"
        @click="toggleIrc"
      >
        <Download :size="14" aria-hidden="true" /> Get from IRC
      </button>
      <a
        v-if="scurryLink"
        :href="scurryLink"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground hover:bg-muted"
        title="Search MyAnonamouse for this book in scurry"
        data-testid="scurry-link"
      >
        <ExternalLink :size="14" aria-hidden="true" /> Open in scurry
      </a>
      <RouterLink
        v-if="libraryLink"
        :to="libraryLink"
        class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground hover:bg-muted"
      >
        <FileSearch :size="14" aria-hidden="true" /> Match a bucket file
      </RouterLink>
    </div>
    <HardcoverDownloadHint v-if="summary" :irc-enabled="summary.ircEnabled" :scurry-url="summary.scurryUrl" />
    <HardcoverIrcPanel
      v-if="summary?.ircEnabled && ircOpen && book.libraryId != null"
      :library-id="book.libraryId"
      :book-id="book.id"
      :initial-query="query"
      @downloaded="handleDownloaded"
    />
  </section>
</template>
