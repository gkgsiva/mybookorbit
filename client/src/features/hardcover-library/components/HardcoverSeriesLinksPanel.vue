<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { refDebounced } from '@vueuse/core'
import { ChevronLeft, ChevronRight, Loader2, Search } from '@lucide/vue'
import type { HardcoverSeriesLink, HardcoverSeriesLinkFilter, UpdateHardcoverSeriesLinkPayload } from '@bookorbit/types'
import { formatNumber } from '@/i18n/formatters'
import { useHardcoverSeriesLinks } from '../composables/useHardcoverSeriesLinks'
import HardcoverSeriesLinkRow from './HardcoverSeriesLinkRow.vue'

const FILTERS: { value: HardcoverSeriesLinkFilter; label: string }[] = [
  { value: 'gaps', label: 'With missing volumes' },
  { value: 'filling', label: 'Being filled' },
  { value: 'unlinked', label: 'Not linked' },
  { value: 'ignored', label: 'Ignored' },
  { value: 'all', label: 'All' },
]

const props = defineProps<{ libraryId: number }>()

const libraryId = computed(() => props.libraryId)
const { items, total, page, pageCount, query, filter, loading, savingId, error, notice, save } = useHardcoverSeriesLinks(libraryId)

const search = ref('')
const debounced = refDebounced(search, 300)
watch(debounced, (value) => (query.value = value))

function handleSave(series: HardcoverSeriesLink, payload: UpdateHardcoverSeriesLinkPayload): void {
  void save(series.seriesId, payload)
}

function prevPage(): void {
  if (page.value > 1) page.value -= 1
}

function nextPage(): void {
  if (page.value < pageCount.value) page.value += 1
}
</script>

<template>
  <div>
    <div class="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2">
      <label class="relative block min-w-0 flex-1">
        <Search :size="14" class="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          v-model="search"
          type="search"
          class="h-8 w-full rounded-md border border-input bg-background ps-8 pe-2 text-sm"
          placeholder="Filter series"
        />
      </label>
      <select v-model="filter" class="h-8 rounded-md border border-input bg-background px-2 text-sm" aria-label="Show">
        <option v-for="option in FILTERS" :key="option.value" :value="option.value">{{ option.label }}</option>
      </select>
    </div>
    <p class="border-b border-border px-4 py-2 text-xs text-muted-foreground">
      Your BookOrbit series, linked to their Hardcover series. Missing volumes are added as books to download and to the series' collection. Automatic
      fills series linked through a Hardcover book (up to 60 books); Fill gaps lets you pick the Hardcover series for the rest. Nothing is changed on
      Hardcover.
    </p>
    <p v-if="notice && !error" class="border-b border-border px-4 py-2 text-xs text-primary">{{ notice }}</p>
    <p v-if="error" class="px-4 py-3 text-sm text-destructive">{{ error }}</p>
    <p v-else-if="loading && items.length === 0" class="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
      <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> Loading series
    </p>
    <p v-else-if="items.length === 0" class="px-4 py-6 text-sm text-muted-foreground">No series here. New series show up after the next sync.</p>
    <ul v-else class="divide-y divide-border">
      <HardcoverSeriesLinkRow
        v-for="series in items"
        :key="series.seriesId"
        :library-id="libraryId"
        :series="series"
        :saving="savingId === series.seriesId"
        @save="(payload: UpdateHardcoverSeriesLinkPayload) => handleSave(series, payload)"
      />
    </ul>
    <nav v-if="pageCount > 1" class="flex items-center justify-between border-t border-border px-4 py-2 text-sm" aria-label="Series pages">
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted disabled:opacity-40"
        :disabled="page <= 1"
        @click="prevPage"
      >
        <ChevronLeft :size="14" class="rtl:rotate-180" aria-hidden="true" /> Previous
      </button>
      <span class="text-muted-foreground tabular-nums">Page {{ page }} of {{ pageCount }} · {{ formatNumber(total) }} series</span>
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted disabled:opacity-40"
        :disabled="page >= pageCount"
        @click="nextPage"
      >
        Next <ChevronRight :size="14" class="rtl:rotate-180" aria-hidden="true" />
      </button>
    </nav>
  </div>
</template>
