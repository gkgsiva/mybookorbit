<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Loader2 } from '@lucide/vue'
import type { MamTorrent } from '@bookorbit/types'

import { formatBytes } from '@/lib/formatting'
import { useMamSearch } from '../composables/useMamSearch'

const SHOWN = 8
const BADGE = 'rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground'

const props = defineProps<{ bookId: number; initialQuery: string; disabled: boolean }>()
const emit = defineEmits<{ download: [searchId: string, torrentId: number, useWedge: boolean] }>()
const { t } = useI18n()

const query = ref(props.initialQuery)
const showAll = ref(false)
const useWedge = ref(false)
const { search, searching, error, start } = useMamSearch(() => props.bookId)

const results = computed(() => (search.value?.state === 'done' ? search.value.results : null))
const shown = computed(() => (showAll.value ? results.value : results.value?.slice(0, SHOWN)) ?? [])
const hiddenCount = computed(() => (results.value?.length ?? 0) - shown.value.length)

const account = computed(() => (results.value ? (search.value?.account ?? null) : null))
const accountText = computed(() => {
  const now = account.value
  if (!now) return ''
  const seeding =
    now.unsatisfiedLimit === null
      ? t('bookSources.mam.account.toSeed', { count: now.unsatisfied ?? 0 })
      : t('bookSources.mam.account.toSeedOf', { count: now.unsatisfied ?? 0, limit: now.unsatisfiedLimit })
  return [
    now.username,
    t('bookSources.mam.account.ratio', { ratio: now.ratio }),
    t('bookSources.mam.account.points', { count: now.bonusPoints }),
    t('bookSources.mam.account.wedges', { count: now.wedges }),
    now.unsatisfied === null ? '' : seeding,
  ]
    .filter(Boolean)
    .join(' · ')
})

function details(torrent: MamTorrent): string {
  return [
    torrent.authors.join(', '),
    torrent.series,
    torrent.formats.join(' ').toUpperCase(),
    torrent.sizeBytes ? formatBytes(torrent.sizeBytes) : '',
    torrent.language,
    t('bookSources.mam.seeders', { count: torrent.seeders }),
  ]
    .filter(Boolean)
    .join(' · ')
}

function badges(torrent: MamTorrent): string[] {
  return [
    torrent.freeleech ? t('bookSources.mam.freeleech') : '',
    torrent.vip ? t('bookSources.mam.vip') : '',
    torrent.snatched ? t('bookSources.mam.snatched') : '',
  ].filter(Boolean)
}

function handleSearch() {
  showAll.value = false
  useWedge.value = false
  void start(query.value)
}

function handleDownload(torrentId: number) {
  if (search.value) emit('download', search.value.id, torrentId, useWedge.value)
}

function handleShowAll() {
  showAll.value = true
}
</script>

<template>
  <div class="space-y-3 rounded-lg border border-border p-3" data-test="mam-panel">
    <form class="flex gap-2" @submit.prevent="handleSearch">
      <input
        v-model="query"
        type="search"
        maxlength="200"
        class="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm text-foreground"
        :aria-label="t('bookSources.mam.query')"
      />
      <button
        type="submit"
        class="h-10 shrink-0 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        :disabled="searching || !query.trim()"
      >
        {{ t('bookSources.mam.search') }}
      </button>
    </form>

    <p v-if="searching" class="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
      <Loader2 class="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" /> {{ t('bookSources.mam.searching') }}
    </p>
    <p v-if="error" class="break-words text-xs text-destructive" role="alert">
      <bdi>{{ error }}</bdi>
    </p>
    <p v-if="search?.helperQuiet" class="text-xs text-destructive" role="status">{{ t('bookSources.mam.helperQuiet') }}</p>

    <template v-if="results">
      <p v-if="account" class="break-words text-xs text-muted-foreground" data-test="mam-account">
        <bdi>{{ accountText }}</bdi>
      </p>
      <label v-if="account && account.wedges > 0 && results.length" class="flex min-h-9 items-center gap-2 text-xs text-foreground">
        <input v-model="useWedge" type="checkbox" class="size-4 shrink-0 accent-primary" data-test="mam-wedge" />
        {{ t('bookSources.mam.useWedge') }}
      </label>
      <p v-if="results.length === 0" class="text-xs text-muted-foreground">{{ t('bookSources.mam.noResults') }}</p>
      <p v-else-if="disabled" class="text-xs text-muted-foreground">{{ t('bookSources.mam.busy') }}</p>
      <ul v-if="results.length" class="space-y-1">
        <li v-for="torrent in shown" :key="torrent.id" class="flex items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
          <span class="min-w-0 flex-1 space-y-0.5">
            <span class="block break-words text-xs text-foreground"
              ><bdi>{{ torrent.title }}</bdi></span
            >
            <span class="block break-words text-[11px] text-muted-foreground"
              ><bdi>{{ details(torrent) }}</bdi></span
            >
            <span v-if="badges(torrent).length" class="flex flex-wrap gap-1">
              <span v-for="badge in badges(torrent)" :key="badge" :class="BADGE">{{ badge }}</span>
            </span>
          </span>
          <button
            type="button"
            class="min-h-9 shrink-0 rounded-md border border-input px-3 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            :disabled="disabled"
            :aria-label="t('bookSources.mam.downloadNamed', { name: torrent.title })"
            @click="handleDownload(torrent.id)"
          >
            {{ t('bookSources.mam.download') }}
          </button>
        </li>
      </ul>
      <button v-if="hiddenCount > 0" type="button" class="min-h-9 text-xs font-medium text-primary hover:underline" @click="handleShowAll">
        {{ t('bookSources.mam.showMore', { count: hiddenCount }) }}
      </button>
    </template>
  </div>
</template>
