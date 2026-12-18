<script setup lang="ts">
import { computed, ref } from 'vue'
import { Link2, Loader2, Unlink } from '@lucide/vue'
import type { HardcoverSeriesCandidate, HardcoverSeriesLink, HardcoverSeriesMode, UpdateHardcoverSeriesLinkPayload } from '@bookorbit/types'
import { fetchSeriesCandidates } from '../api/hardcover-library.api'

const MODE_LABELS: Record<HardcoverSeriesMode, string> = {
  auto: 'Automatic',
  fill: 'Fill',
  show: 'Show only',
  ignore: 'Ignore',
}
const MODES = Object.keys(MODE_LABELS) as HardcoverSeriesMode[]

const props = defineProps<{ libraryId: number; series: HardcoverSeriesLink; saving: boolean }>()
const emit = defineEmits<{ save: [payload: UpdateHardcoverSeriesLinkPayload] }>()

const picking = ref(false)
const candidates = ref<HardcoverSeriesCandidate[]>([])
const searching = ref(false)
const searchError = ref<string | null>(null)

const missing = computed(() => (props.series.hardcoverCount === null ? null : Math.max(0, props.series.hardcoverCount - props.series.bookCount)))

const state = computed(() => {
  const s = props.series
  if (s.mode === 'ignore') return { label: 'Ignored', tone: 'text-muted-foreground' }
  if (s.hardcoverSeriesId === null) return { label: 'Not linked to Hardcover', tone: 'text-muted-foreground' }
  if (s.filling) return { label: 'Missing volumes added', tone: 'text-primary' }
  if (s.mode === 'show') return { label: 'Show only', tone: 'text-muted-foreground' }
  if (s.matchedBy === 'manual') return { label: 'Linked, not filling', tone: 'text-muted-foreground' }
  return { label: 'Long series: choose Fill to add its volumes', tone: 'text-muted-foreground' }
})

const fillLabel = computed(() => (props.series.hardcoverSeriesId === null ? 'Fill gaps' : 'Change Hardcover series'))

async function openPicker(): Promise<void> {
  picking.value = !picking.value
  if (!picking.value) return
  searching.value = true
  searchError.value = null
  try {
    candidates.value = await fetchSeriesCandidates(props.libraryId, props.series.seriesId)
  } catch (err) {
    searchError.value = err instanceof Error ? err.message : String(err)
  } finally {
    searching.value = false
  }
}

function handleMode(event: Event): void {
  emit('save', { mode: (event.target as HTMLSelectElement).value as HardcoverSeriesMode })
}

function pick(candidate: HardcoverSeriesCandidate): void {
  picking.value = false
  emit('save', { hardcoverSeriesId: candidate.id, mode: 'fill' })
}

function handleUnlink(): void {
  emit('save', { hardcoverSeriesId: null, mode: 'auto' })
}
</script>

<template>
  <li class="space-y-2 px-4 py-3">
    <div class="flex flex-wrap items-center gap-2">
      <div class="min-w-0 flex-1">
        <RouterLink
          :to="{ name: 'series-detail', params: { seriesId: series.seriesId } }"
          class="block truncate text-sm font-medium text-foreground hover:underline"
        >
          {{ series.name }}
        </RouterLink>
        <p class="text-xs text-muted-foreground tabular-nums">
          {{ series.bookCount }} in the library · {{ series.withFile }} with a file
          <template v-if="series.hardcoverSeriesId !== null">
            · Hardcover: {{ series.hardcoverSeriesName }}
            <template v-if="series.hardcoverCount !== null"
              >({{ series.hardcoverCount }} books<template v-if="missing">, {{ missing }} missing</template>)</template
            >
            <template v-if="series.matchedBy === 'manual'"> · chosen by you</template>
          </template>
        </p>
        <p class="text-xs" :class="state.tone">{{ state.label }}</p>
      </div>
      <Loader2 v-if="saving" class="size-4 text-muted-foreground motion-safe:animate-spin" aria-label="Saving" />
      <select
        class="h-8 rounded-md border border-input bg-background px-2 text-sm"
        :value="series.mode"
        :disabled="saving"
        aria-label="Missing volumes"
        @change="handleMode"
      >
        <option v-for="mode in MODES" :key="mode" :value="mode">{{ MODE_LABELS[mode] }}</option>
      </select>
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input px-2.5 text-[13px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
        :disabled="saving"
        @click="openPicker"
      >
        <Link2 :size="14" aria-hidden="true" /> {{ fillLabel }}
      </button>
      <button
        v-if="series.matchedBy === 'manual'"
        type="button"
        class="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
        :disabled="saving"
        title="Forget the series you chose; the link is worked out from the books again"
        @click="handleUnlink"
      >
        <Unlink :size="14" aria-hidden="true" /> Unlink
      </button>
    </div>
    <div v-if="picking" class="rounded-md border border-border bg-background p-2">
      <p v-if="searching" class="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> Searching Hardcover
      </p>
      <p v-else-if="searchError" class="text-sm text-destructive">{{ searchError }}</p>
      <p v-else-if="candidates.length === 0" class="text-sm text-muted-foreground">Hardcover has no series with this name.</p>
      <template v-else>
        <p class="mb-1 text-xs text-muted-foreground">Pick the Hardcover series. Its missing volumes are added as books to download.</p>
        <ul class="divide-y divide-border">
          <li v-for="candidate in candidates" :key="candidate.id">
            <button
              type="button"
              class="flex w-full flex-wrap items-baseline gap-x-2 px-2 py-1.5 text-start text-sm hover:bg-muted"
              @click="pick(candidate)"
            >
              <span class="font-medium text-foreground">{{ candidate.name }}</span>
              <span class="text-xs text-muted-foreground">
                <template v-if="candidate.count !== null">{{ candidate.count }} books</template>
                <template v-if="candidate.author"> · {{ candidate.author }}</template>
              </span>
            </button>
          </li>
        </ul>
      </template>
    </div>
  </li>
</template>
