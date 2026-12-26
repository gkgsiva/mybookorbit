<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Loader2 } from '@lucide/vue'

import { formatBytes } from '@/lib/formatting'
import { isRunning, useIrcDownload } from '../composables/useIrcDownload'

const SHOWN = 8

const props = defineProps<{ bookId: number; initialQuery: string }>()
const emit = defineEmits<{ added: [] }>()
const { t } = useI18n()

const query = ref(props.initialQuery)
const showAll = ref(false)
const { search, download, error, startSearch, startDownload } = useIrcDownload(() => props.bookId, handleDownloaded)

const searching = computed(() => isRunning(search.value))
const downloading = computed(() => isRunning(download.value))
const results = computed(() => (download.value?.state === 'done' ? null : (search.value?.results ?? null)))
const shown = computed(() => (showAll.value ? results.value : results.value?.slice(0, SHOWN)) ?? [])
const hiddenCount = computed(() => (results.value?.length ?? 0) - shown.value.length)
const progress = computed(() => {
  const job = download.value
  return job && job.size > 0 ? Math.min(100, Math.round((job.received / job.size) * 100)) : null
})

function resultDetails(result: (typeof shown.value)[number]): string {
  return [result.bot, result.bytes ? formatBytes(result.bytes) : '', ...result.why].filter(Boolean).join(' · ')
}

function handleDownloaded() {
  emit('added')
}

function handleSearch() {
  showAll.value = false
  void startSearch(query.value)
}

function handleDownload(index: number) {
  void startDownload(index)
}

function handleShowAll() {
  showAll.value = true
}
</script>

<template>
  <div class="space-y-3 rounded-lg border border-border p-3" data-test="irc-panel">
    <form class="flex gap-2" @submit.prevent="handleSearch">
      <input
        v-model="query"
        type="search"
        class="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm text-foreground"
        :aria-label="t('bookSources.irc.query')"
      />
      <button
        type="submit"
        class="h-10 shrink-0 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        :disabled="searching || downloading || !query.trim()"
      >
        {{ t('bookSources.irc.search') }}
      </button>
    </form>

    <p v-if="error" class="text-xs text-destructive" role="alert">{{ error }}</p>

    <p
      v-if="search && search.state !== 'done'"
      class="flex items-start gap-1.5 text-xs"
      :class="searching ? 'text-muted-foreground' : 'text-destructive'"
      role="status"
    >
      <Loader2 v-if="searching" class="mt-px size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
      <bdi>{{ search.status }}</bdi>
    </p>

    <div v-if="download" class="space-y-1.5 text-xs" role="status">
      <p class="flex items-start gap-1.5" :class="download.state === 'error' ? 'text-destructive' : 'text-foreground'">
        <Loader2 v-if="downloading" class="mt-px size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
        <bdi class="min-w-0 break-words">{{ download.status }}</bdi>
      </p>
      <div
        v-if="downloading && progress !== null"
        class="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        :aria-label="t('bookSources.irc.progress')"
        :aria-valuenow="progress"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div class="h-full bg-primary" :style="{ width: `${progress}%` }" />
      </div>
    </div>

    <template v-if="results">
      <p v-if="results.length === 0" class="text-xs text-muted-foreground">{{ t('bookSources.irc.noResults') }}</p>
      <ul v-else class="space-y-1">
        <li v-for="(result, position) in shown" :key="result.index" class="flex items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
          <span class="min-w-0 flex-1">
            <span class="block break-words text-xs text-foreground">
              <span
                v-if="position === 0 && search?.bestSure"
                class="me-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-primary"
                >{{ t('bookSources.irc.best') }}</span
              >
              <bdi>{{ result.title }}</bdi>
            </span>
            <span class="block text-[11px] text-muted-foreground"
              ><bdi>{{ resultDetails(result) }}</bdi></span
            >
            <span v-if="result.warn.length" class="block text-[11px] text-destructive"
              ><bdi>{{ result.warn.join(', ') }}</bdi></span
            >
          </span>
          <button
            type="button"
            class="min-h-9 shrink-0 rounded-md border border-input px-3 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            :disabled="downloading"
            :aria-label="t('bookSources.irc.downloadNamed', { name: result.title })"
            @click="handleDownload(result.index)"
          >
            {{ t('bookSources.irc.download') }}
          </button>
        </li>
      </ul>
      <button v-if="hiddenCount > 0" type="button" class="min-h-9 text-xs font-medium text-primary hover:underline" @click="handleShowAll">
        {{ t('bookSources.irc.showMore', { count: hiddenCount }) }}
      </button>
    </template>
  </div>
</template>
