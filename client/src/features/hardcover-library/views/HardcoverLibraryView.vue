<script setup lang="ts">
import { SECRET_INPUT_ATTRS } from '@/lib/secret-input'
import { computed, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { refDebounced } from '@vueuse/core'
import {
  BookMarked,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Library as LibraryIcon,
  Loader2,
  RefreshCw,
  Search,
  Settings2,
  TriangleAlert,
  Wand2,
} from '@lucide/vue'
import { DEFAULT_HARDCOVER_LIBRARY_INCLUDE, type HardcoverLibraryInclude, type HardcoverLibraryJobStatus } from '@bookorbit/types'
import { formatNumber } from '@/i18n/formatters'
import HardcoverBucketFolderPicker from '../components/HardcoverBucketFolderPicker.vue'
import HardcoverFolderCollectionModal from '../components/HardcoverFolderCollectionModal.vue'
import HardcoverMatchedRow from '../components/HardcoverMatchedRow.vue'
import HardcoverNextPanel from '../components/HardcoverNextPanel.vue'
import HardcoverSeriesLinksPanel from '../components/HardcoverSeriesLinksPanel.vue'
import HardcoverSeriesPanel from '../components/HardcoverSeriesPanel.vue'
import HardcoverUnmatchedRow from '../components/HardcoverUnmatchedRow.vue'
import { useHardcoverLibrary, type HardcoverBookTab } from '../composables/useHardcoverLibrary'
import { useHardcoverStatusSync } from '../composables/useHardcoverNext'

type Section = HardcoverBookTab | 'series' | 'gaps' | 'next'

const JOB_TITLES: Record<string, string> = { sync: 'Hardcover sync', match: 'Matching', collection: 'Collection from folder' }

const INCLUDE_LABELS: Record<keyof HardcoverLibraryInclude, string> = {
  lists: 'Lists',
  wantToRead: 'Want to read',
  followedSeries: 'Followed series',
  readSeries: 'Series you read',
  allShelves: 'All other shelves',
}

const route = useRoute()
const libraryId = computed(() => Number(route.params.id))
const {
  summary,
  error,
  tab,
  items,
  matchedItems,
  total,
  page,
  pageCount,
  query,
  loadingBooks,
  pending,
  busy,
  sync,
  autoMatch,
  match,
  changeFile,
  unmatch,
  save,
  refresh,
  reload,
} = useHardcoverLibrary(libraryId)
const folderModalOpen = ref(false)
const section = ref<Section>('unmatched')
const showsBooks = computed(() => section.value === 'unmatched' || section.value === 'matched')
const statusSync = useHardcoverStatusSync(libraryId)
const lastAutoMatch = computed(() => {
  if (!summary.value?.lastAutoMatchAt) return null
  const at = new Date(summary.value.lastAutoMatchAt).toLocaleString()
  return `${at}, ${formatNumber(summary.value.lastAutoMatchCount ?? 0)} queued`
})

const search = ref('')
const debouncedSearch = refDebounced(search, 300)
watch(debouncedSearch, (value) => {
  page.value = 1
  query.value = value
})

const settingsOpen = ref(false)
const settings = reactive({
  bucketPrefix: '',
  apiToken: '',
  autoSync: true,
  autoMatch: true,
  include: { ...DEFAULT_HARDCOVER_LIBRARY_INCLUDE } as HardcoverLibraryInclude,
})
const autoQueued = ref<number | null>(null)

const syncRunning = computed(() => summary.value?.syncJob.state === 'running')
const matchRunning = computed(() => summary.value?.matchJob.state === 'running')
const shownCount = computed(() => (tab.value === 'matched' ? matchedItems.value.length : items.value.length))
const unmatchedCount = computed(() => (summary.value ? summary.value.bookCount - summary.value.matchedCount : 0))
const lastSynced = computed(() => (summary.value?.lastSyncedAt ? new Date(summary.value.lastSyncedAt).toLocaleString() : 'never'))
const jobs = computed(() =>
  [summary.value?.syncJob, summary.value?.matchJob, summary.value?.collectionJob].filter((job): job is HardcoverLibraryJobStatus =>
    Boolean(job && job.state !== 'idle'),
  ),
)

function percent(job: HardcoverLibraryJobStatus): number {
  return job.total > 0 ? Math.min(100, Math.round((job.processed / job.total) * 100)) : 0
}

function jobTitle(job: HardcoverLibraryJobStatus): string {
  return JOB_TITLES[job.kind ?? ''] ?? 'Job'
}

function openSettings(): void {
  if (!summary.value) return
  settings.bucketPrefix = summary.value.bucketPrefix
  settings.apiToken = ''
  settings.autoSync = summary.value.autoSync
  settings.autoMatch = summary.value.autoMatch
  settings.include = { ...summary.value.include }
  settingsOpen.value = !settingsOpen.value
}

async function handleSaveSettings(): Promise<void> {
  const saved = await save({
    bucketPrefix: settings.bucketPrefix,
    autoSync: settings.autoSync,
    autoMatch: settings.autoMatch,
    include: { ...settings.include },
    ...(settings.apiToken.trim() ? { apiToken: settings.apiToken.trim() } : {}),
  })
  if (saved) settingsOpen.value = false
}

async function handleSync(): Promise<void> {
  await sync()
}

async function handleAutoMatch(): Promise<void> {
  const result = await autoMatch()
  autoQueued.value = result?.queued ?? null
}

async function handleMatch(bookId: number, objectKey: string): Promise<void> {
  await match(bookId, objectKey)
}

async function handleChangeFile(bookId: number, objectKey: string): Promise<void> {
  await changeFile(bookId, objectKey)
}

function handleDownloaded(): void {
  void refresh()
  void reload()
}

async function handleUnmatch(bookId: number): Promise<void> {
  await unmatch(bookId)
}

function selectSection(next: Section): void {
  section.value = next
  if (next === 'unmatched' || next === 'matched') tab.value = next
}

function showUnmatched(): void {
  selectSection('unmatched')
}

function showMatched(): void {
  selectSection('matched')
}

function showSeries(): void {
  selectSection('series')
}

function showGaps(): void {
  selectSection('gaps')
}

function showNext(): void {
  selectSection('next')
}

function sectionClass(name: Section): string {
  return section.value === name ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
}

async function handleStatusSyncToggle(): Promise<void> {
  await statusSync.toggle(!statusSync.state.value?.libraryIncluded)
}

function openFolderModal(): void {
  folderModalOpen.value = true
}

function closeFolderModal(): void {
  folderModalOpen.value = false
}

async function handleFolderStarted(): Promise<void> {
  folderModalOpen.value = false
  await refresh()
}

function prevPage(): void {
  if (page.value > 1) page.value -= 1
}

function nextPage(): void {
  if (page.value < pageCount.value) page.value += 1
}
</script>

<template>
  <div class="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 sm:px-6">
    <header class="flex flex-wrap items-start gap-3">
      <span class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary" aria-hidden="true">
        <BookMarked :size="20" />
      </span>
      <div class="min-w-0 flex-1">
        <p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Hardcover library</p>
        <h1 class="truncate text-xl font-semibold text-foreground">{{ summary?.libraryName ?? 'Loading' }}</h1>
        <p v-if="summary" class="text-xs text-muted-foreground">
          <template v-if="summary.hardcoverUsername">@{{ summary.hardcoverUsername }} · </template>Last synced {{ lastSynced }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <RouterLink
          :to="{ name: 'library', params: { id: libraryId } }"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input px-3 text-[13px] font-medium text-foreground hover:bg-muted"
        >
          <LibraryIcon :size="14" aria-hidden="true" /> Open library
        </RouterLink>
        <button
          v-if="summary?.cloudStorageEnabled"
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input px-3 text-[13px] font-medium text-foreground hover:bg-muted"
          @click="openFolderModal"
        >
          <FolderOpen :size="14" aria-hidden="true" /> Collection from folder
        </button>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input px-3 text-[13px] font-medium text-foreground hover:bg-muted"
          :aria-expanded="settingsOpen"
          @click="openSettings"
        >
          <Settings2 :size="14" aria-hidden="true" /> Settings
        </button>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          :disabled="syncRunning"
          @click="handleSync"
        >
          <RefreshCw :size="14" :class="syncRunning ? 'motion-safe:animate-spin' : ''" aria-hidden="true" /> Sync from Hardcover
        </button>
      </div>
    </header>

    <p
      v-if="error"
      class="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
      role="alert"
    >
      <TriangleAlert :size="16" class="mt-0.5 shrink-0" aria-hidden="true" /> {{ error }}
    </p>
    <p
      v-if="summary?.lastSyncError"
      class="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-sm text-foreground"
    >
      <TriangleAlert :size="16" class="mt-0.5 shrink-0 text-warning" aria-hidden="true" /> Last sync failed: {{ summary.lastSyncError }}
    </p>
    <p v-if="summary && !summary.cloudStorageEnabled" class="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
      Cloud storage is off on this server, so books can be imported from Hardcover but not matched to bucket files.
    </p>

    <dl v-if="summary" class="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div class="rounded-lg border border-border bg-card px-3 py-2">
        <dt class="text-xs text-muted-foreground">Books</dt>
        <dd class="text-lg font-semibold text-foreground tabular-nums">{{ formatNumber(summary.bookCount) }}</dd>
      </div>
      <div class="rounded-lg border border-border bg-card px-3 py-2">
        <dt class="text-xs text-muted-foreground">Matched</dt>
        <dd class="text-lg font-semibold text-foreground tabular-nums">{{ formatNumber(summary.matchedCount) }}</dd>
      </div>
      <div class="rounded-lg border border-border bg-card px-3 py-2">
        <dt class="text-xs text-muted-foreground">Lists and shelves</dt>
        <dd class="text-lg font-semibold text-foreground tabular-nums">{{ formatNumber(summary.listCount) }}</dd>
      </div>
      <div class="rounded-lg border border-border bg-card px-3 py-2">
        <dt class="text-xs text-muted-foreground">Series</dt>
        <dd class="text-lg font-semibold text-foreground tabular-nums">{{ formatNumber(summary.seriesCount) }}</dd>
      </div>
    </dl>

    <div v-for="job in jobs" :key="job.kind ?? 'job'" class="space-y-1.5 rounded-lg border border-border bg-card px-3 py-2">
      <div class="flex items-center gap-2 text-sm">
        <Loader2 v-if="job.state === 'running'" class="size-4 text-primary motion-safe:animate-spin" aria-hidden="true" />
        <TriangleAlert v-else-if="job.state === 'error'" :size="16" class="text-destructive" aria-hidden="true" />
        <span class="font-medium text-foreground">{{ jobTitle(job) }}</span>
        <span class="min-w-0 flex-1 truncate text-muted-foreground">{{ job.message }}</span>
      </div>
      <div v-if="job.state === 'running' && job.total > 0" class="h-1.5 overflow-hidden rounded-full bg-muted">
        <div class="h-full rounded-full bg-primary transition-[width]" :style="{ width: `${percent(job)}%` }" />
      </div>
    </div>

    <section v-if="settingsOpen && summary" class="space-y-4 rounded-lg border border-border bg-card p-4">
      <h2 class="text-sm font-semibold text-foreground">Settings</h2>
      <fieldset class="space-y-1.5">
        <legend class="mb-1 text-sm font-medium text-foreground">Books to bring in on the next sync</legend>
        <label v-for="(label, key) in INCLUDE_LABELS" :key="key" class="flex items-center gap-2 text-sm text-foreground">
          <input v-model="settings.include[key]" type="checkbox" class="size-4 accent-primary" /> {{ label }}
        </label>
      </fieldset>
      <div class="space-y-1.5">
        <span class="text-sm font-medium text-foreground">Bucket folder to match files from</span>
        <HardcoverBucketFolderPicker v-model="settings.bucketPrefix" />
      </div>
      <fieldset class="space-y-1.5">
        <legend class="mb-1 text-sm font-medium text-foreground">Automatic</legend>
        <label class="flex items-center gap-2 text-sm text-foreground">
          <input v-model="settings.autoSync" type="checkbox" class="size-4 accent-primary" /> Sync from Hardcover once a day
        </label>
        <label class="flex items-center gap-2 text-sm text-foreground">
          <input v-model="settings.autoMatch" type="checkbox" class="size-4 accent-primary" /> Match new bucket files after each sync and every few
          hours
        </label>
        <p v-if="lastAutoMatch" class="text-xs text-muted-foreground">Last bucket check: {{ lastAutoMatch }}</p>
      </fieldset>
      <div class="space-y-1.5 rounded-md border border-border p-3">
        <div class="flex flex-wrap items-center gap-2">
          <span class="min-w-0 flex-1 text-sm font-medium text-foreground">Send reading status and progress to Hardcover</span>
          <button
            v-if="statusSync.state.value?.permitted"
            type="button"
            class="h-8 rounded-md border border-input px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
            :disabled="statusSync.saving.value"
            @click="handleStatusSyncToggle"
          >
            {{ statusSync.state.value?.libraryIncluded ? 'Turn off' : 'Turn on' }}
          </button>
        </div>
        <p class="text-xs text-muted-foreground">
          <template v-if="!statusSync.state.value">Checking</template>
          <template v-else-if="!statusSync.state.value.permitted">Your account is not allowed to sync to Hardcover. An admin can grant it.</template>
          <template v-else-if="statusSync.state.value.libraryIncluded"
            >On. When you start, finish or rate a book of this library, Hardcover is updated.
            {{ statusSync.state.value.selectedOnly ? 'Only books you pick one by one sync (Settings, Hardcover).' : '' }}</template
          >
          <template v-else
            >Off. Turning it on uses BookOrbit's Hardcover sync with this library's key
            {{ statusSync.state.value.connected ? '' : 'and leaves your other libraries out' }}.</template
          >
        </p>
        <p v-if="statusSync.error.value" class="text-xs text-destructive">{{ statusSync.error.value }}</p>
      </div>
      <label class="block space-y-1.5">
        <span class="text-sm font-medium text-foreground">New Hardcover API key</span>
        <input
          v-model="settings.apiToken"
          v-bind="SECRET_INPUT_ATTRS"
          type="text"
          class="input-secret h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          placeholder="Leave empty to keep the current key"
        />
      </label>
      <div class="flex justify-end">
        <button
          type="button"
          class="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90"
          @click="handleSaveSettings"
        >
          Save settings
        </button>
      </div>
    </section>

    <section class="rounded-lg border border-border bg-card">
      <div class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <div class="flex min-w-0 flex-1 flex-wrap gap-1" role="tablist" aria-label="Books">
          <button
            type="button"
            role="tab"
            class="h-8 rounded-md px-3 text-sm font-medium"
            :class="sectionClass('unmatched')"
            :aria-selected="section === 'unmatched'"
            @click="showUnmatched"
          >
            Not matched ({{ formatNumber(unmatchedCount) }})
          </button>
          <button
            type="button"
            role="tab"
            class="h-8 rounded-md px-3 text-sm font-medium"
            :class="sectionClass('matched')"
            :aria-selected="section === 'matched'"
            @click="showMatched"
          >
            Matched ({{ formatNumber(summary?.matchedCount ?? 0) }})
          </button>
          <button
            type="button"
            role="tab"
            class="h-8 rounded-md px-3 text-sm font-medium"
            :class="sectionClass('series')"
            :aria-selected="section === 'series'"
            @click="showSeries"
          >
            Series
          </button>
          <button
            type="button"
            role="tab"
            class="h-8 rounded-md px-3 text-sm font-medium"
            :class="sectionClass('gaps')"
            :aria-selected="section === 'gaps'"
            @click="showGaps"
          >
            Series gaps
          </button>
          <button
            type="button"
            role="tab"
            class="h-8 rounded-md px-3 text-sm font-medium"
            :class="sectionClass('next')"
            :aria-selected="section === 'next'"
            @click="showNext"
          >
            Next to read
          </button>
        </div>
        <button
          v-if="summary?.cloudStorageEnabled && section === 'unmatched'"
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input px-3 text-[13px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
          :disabled="busy || unmatchedCount === 0"
          title="Links every book whose best file scores 90 or more and is clearly better than the next one"
          @click="handleAutoMatch"
        >
          <Wand2 :size="14" aria-hidden="true" /> Match all clear matches
        </button>
      </div>
      <HardcoverSeriesPanel v-if="section === 'series'" :library-id="libraryId" />
      <HardcoverSeriesLinksPanel v-else-if="section === 'gaps'" :library-id="libraryId" />
      <HardcoverNextPanel v-else-if="section === 'next'" :library-id="libraryId" />
      <template v-if="showsBooks">
        <p v-if="autoQueued !== null && matchRunning" class="border-b border-border px-4 py-2 text-xs text-muted-foreground">
          {{ formatNumber(autoQueued) }} books queued for matching.
        </p>
        <div class="border-b border-border px-4 py-2">
          <label class="relative block">
            <Search :size="14" class="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              v-model="search"
              type="search"
              class="h-8 w-full rounded-md border border-input bg-background ps-8 pe-2 text-sm"
              :placeholder="tab === 'matched' ? 'Filter by title, author, series or file' : 'Filter by title, author or series'"
            />
          </label>
        </div>
        <p v-if="loadingBooks && shownCount === 0" class="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
          <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> Loading books
        </p>
        <p v-else-if="tab === 'matched' && matchedItems.length === 0" class="px-4 py-6 text-sm text-muted-foreground">No book has a file yet.</p>
        <ul v-else-if="tab === 'matched'" class="divide-y divide-border">
          <HardcoverMatchedRow
            v-for="book in matchedItems"
            :key="book.bookId"
            :library-id="libraryId"
            :book="book"
            :pending="pending.has(book.bookId)"
            @change="(key: string) => handleChangeFile(book.bookId, key)"
            @unmatch="handleUnmatch(book.bookId)"
          />
        </ul>
        <p v-else-if="items.length === 0" class="px-4 py-6 text-sm text-muted-foreground">
          {{ syncRunning ? 'Books appear here as the sync adds them.' : 'Every book has a file.' }}
        </p>
        <ul v-else class="divide-y divide-border">
          <HardcoverUnmatchedRow
            v-for="book in items"
            :key="book.bookId"
            :library-id="libraryId"
            :book="book"
            :pending="pending.has(book.bookId)"
            :irc-enabled="summary?.ircEnabled ?? false"
            :scurry-url="summary?.scurryUrl ?? null"
            :bucket-prefix="summary?.bucketPrefix ?? ''"
            @match="(key: string) => handleMatch(book.bookId, key)"
            @downloaded="handleDownloaded"
          />
        </ul>
        <nav v-if="pageCount > 1" class="flex items-center justify-between border-t border-border px-4 py-2 text-sm" aria-label="Pages">
          <button
            type="button"
            class="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted disabled:opacity-40"
            :disabled="page <= 1"
            @click="prevPage"
          >
            <ChevronLeft :size="14" class="rtl:rotate-180" aria-hidden="true" /> Previous
          </button>
          <span class="text-muted-foreground tabular-nums">Page {{ page }} of {{ pageCount }} · {{ formatNumber(total) }} books</span>
          <button
            type="button"
            class="inline-flex h-8 items-center gap-1 rounded-md px-2 hover:bg-muted disabled:opacity-40"
            :disabled="page >= pageCount"
            @click="nextPage"
          >
            Next <ChevronRight :size="14" class="rtl:rotate-180" aria-hidden="true" />
          </button>
        </nav>
      </template>
    </section>
    <HardcoverFolderCollectionModal
      v-if="folderModalOpen && summary"
      :library-id="libraryId"
      :initial-folder="summary.bucketPrefix"
      @close="closeFolderModal"
      @started="handleFolderStarted"
    />
  </div>
</template>
