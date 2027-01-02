<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Cloud, Download, ExternalLink, Loader2, Magnet, Server } from '@lucide/vue'
import type { BucketFileSuggestion } from '@bookorbit/types'

import { useBookSources } from '../composables/useBookSources'
import { useBucketCopy } from '../composables/useBucketCopy'
import { useMamDownload } from '../composables/useMamDownload'
import { downloadQuery, scurrySearchUrl } from '../lib/download-query'
import BucketFilePicker from './BucketFilePicker.vue'
import IrcPanel from './IrcPanel.vue'
import MamDownloadCard from './MamDownloadCard.vue'
import MamPanel from './MamPanel.vue'

type Source = 'bucket' | 'server' | 'irc' | 'mam'

const BUTTON =
  'inline-flex min-h-11 items-center gap-2 rounded-md border border-input bg-background px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

const props = defineProps<{ bookId: number; title: string; authors: string[]; suggestions?: BucketFileSuggestion[] }>()
const emit = defineEmits<{ added: [] }>()
const { t } = useI18n()
const { sources, ensureSources } = useBookSources()
const { status, copy, reset } = useBucketCopy(() => props.bookId, handleAdded)

const mam = useMamDownload(() => props.bookId, handleAdded)

const open = ref<Source | null>(null)
const wanted = computed(() => ({ title: props.title, authors: props.authors }))
const query = computed(() => downloadQuery(wanted.value))
const scurryLink = computed(() => scurrySearchUrl(sources.value?.scurryUrl ?? null, wanted.value))
const hasSource = computed(() => {
  const on = sources.value
  return on !== null && (on.bucketEnabled || on.serverEnabled || on.ircEnabled || on.mamEnabled || scurryLink.value !== null)
})
const mamDownload = computed(() => mam.download.value)
const mamError = computed(() => mam.error.value)
const mamBusy = computed(() => mamDownload.value !== null && mamDownload.value.state !== 'error')
const copying = computed(() => status.value.state === 'waiting')

function toggle(source: Source) {
  open.value = open.value === source ? null : source
}

function toggleBucket() {
  toggle('bucket')
}

function toggleServer() {
  toggle('server')
}

function toggleIrc() {
  toggle('irc')
}

function toggleMam() {
  toggle('mam')
}

async function handleMamDownload(searchId: string, torrentId: number, useWedge: boolean) {
  if (await mam.start(searchId, torrentId, useWedge)) open.value = null
}

async function loadMamDownload() {
  await ensureSources()
  if (sources.value?.mamEnabled) await mam.load()
}

function handleAdded() {
  open.value = null
  emit('added')
}

function handlePick(key: string) {
  void copy(key)
}

function handleServerPick(key: string) {
  void copy(key, 'server')
}

watch(
  () => props.bookId,
  () => {
    open.value = null
    reset()
    void loadMamDownload()
  },
)
onMounted(loadMamDownload)
</script>

<template>
  <section v-if="hasSource && sources" class="space-y-3" :aria-label="t('bookSources.title')" data-test="get-book-panel">
    <div class="flex flex-wrap gap-2">
      <button
        v-if="sources.bucketEnabled"
        type="button"
        :class="BUTTON"
        :aria-expanded="open === 'bucket'"
        data-test="bucket-toggle"
        @click="toggleBucket"
      >
        <Cloud class="size-4" aria-hidden="true" /> {{ t('bookSources.bucket.choose') }}
      </button>
      <button
        v-if="sources.serverEnabled"
        type="button"
        :class="BUTTON"
        :aria-expanded="open === 'server'"
        data-test="server-toggle"
        @click="toggleServer"
      >
        <Server class="size-4" aria-hidden="true" /> {{ t('bookSources.server.choose') }}
      </button>
      <button v-if="sources.ircEnabled" type="button" :class="BUTTON" :aria-expanded="open === 'irc'" data-test="irc-toggle" @click="toggleIrc">
        <Download class="size-4" aria-hidden="true" /> {{ t('bookSources.irc.open') }}
      </button>
      <button v-if="sources.mamEnabled" type="button" :class="BUTTON" :aria-expanded="open === 'mam'" data-test="mam-toggle" @click="toggleMam">
        <Magnet class="size-4" aria-hidden="true" /> {{ t('bookSources.mam.open') }}
      </button>
      <a v-if="scurryLink" :href="scurryLink" target="_blank" rel="noopener noreferrer" :class="BUTTON" data-test="scurry-link">
        <ExternalLink class="size-4" aria-hidden="true" /> {{ t('bookSources.scurry.open') }}
      </a>
    </div>
    <p v-if="copying" class="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
      <Loader2 class="size-3.5 motion-safe:animate-spin" aria-hidden="true" /> {{ t('bookSources.bucket.copying') }}
    </p>
    <p v-else-if="status.state === 'error'" class="text-xs text-destructive" role="alert">
      {{ t('bookSources.bucket.copyFailed', { reason: status.error ?? '' }) }}
    </p>
    <MamDownloadCard v-if="mamDownload" :download="mamDownload" @choose="mam.choose" @stop="mam.stop" />
    <p v-if="mamError" class="text-xs text-destructive" role="alert">{{ mamError }}</p>
    <BucketFilePicker
      v-if="open === 'bucket'"
      :key="`bucket:${bookId}`"
      store="bucket"
      :book-id="bookId"
      :known="suggestions"
      :disabled="copying"
      @pick="handlePick"
    />
    <BucketFilePicker
      v-else-if="open === 'server'"
      :key="`server:${bookId}`"
      store="server"
      :book-id="bookId"
      :disabled="copying"
      @pick="handleServerPick"
    />
    <IrcPanel v-else-if="open === 'irc'" :key="bookId" :book-id="bookId" :initial-query="query" @added="handleAdded" />
    <MamPanel v-else-if="open === 'mam'" :key="bookId" :book-id="bookId" :initial-query="query" :disabled="mamBusy" @download="handleMamDownload" />
  </section>
</template>
