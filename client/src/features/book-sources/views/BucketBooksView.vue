<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { refDebounced } from '@vueuse/core'
import { BookPlus, Loader2, RefreshCw } from '@lucide/vue'
import type { BucketBookFilter, EditBucketBookPayload } from '@bookorbit/types'

import { useLibraries } from '@/features/library/composables/useLibraries'
import BucketBookRow from '../components/BucketBookRow.vue'
import BucketRunStatus from '../components/BucketRunStatus.vue'
import { useBucketBooks } from '../composables/useBucketBooks'
import { defaultChoice, toPayload, type Choice } from '../lib/bucket-book-choice'

const BUTTON =
  'inline-flex min-h-11 items-center gap-2 rounded-md border border-input px-4 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40'
const PRIMARY =
  'inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'
const FILTERS: BucketBookFilter[] = ['all', 'clear', 'check', 'hidden']
const OUTCOMES = ['created', 'attached', 'present', 'unsure', 'failed'] as const

const { t } = useI18n()
const route = useRoute()
const { libraries } = useLibraries()

const libraryId = computed(() => Number(route.params.id))
const libraryName = computed(() => libraries.value.find((library) => library.id === libraryId.value)?.name ?? '')
const typed = ref('')
const settled = refDebounced(typed, 300)
const {
  query,
  show,
  page,
  pageCount,
  result,
  loading,
  loadFailed,
  status,
  busy,
  actionError,
  options,
  load,
  scan,
  createClear,
  create,
  stop,
  edit,
  hide,
} = useBucketBooks(() => libraryId.value)

const selected = ref(new Set<string>())
const choices = reactive(new Map<string, Choice>())

const books = computed(() => result.value?.items ?? [])
const scanning = computed(() => status.value?.scan.running === true)
const creating = computed(() => status.value?.create.running === true)
const counts = computed(() => {
  const { clear = 0, check = 0, hidden = 0 } = result.value?.counts ?? {}
  return { all: clear + check, clear, check, hidden }
})
const outcomes = computed(() =>
  OUTCOMES.flatMap((name) => {
    const count = status.value?.create[name] ?? 0
    return count > 0 ? [t(`bookSources.create.${name}`, { count })] : []
  }).join(', '),
)
const selectable = computed(() => books.value.filter((book) => !book.hidden))
const allSelected = computed(() => selectable.value.length > 0 && selectable.value.every((book) => selected.value.has(book.workId)))

function setSelected(workId: string, on: boolean) {
  const next = new Set(selected.value)
  if (on) next.add(workId)
  else next.delete(workId)
  selected.value = next
}

function setChoice(workId: string, choice: Choice) {
  choices.set(workId, choice)
}

function togglePage() {
  selected.value = allSelected.value ? new Set() : new Set(selectable.value.map((book) => book.workId))
}

async function createSelected() {
  const items = selectable.value
    .filter((book) => selected.value.has(book.workId))
    .map((book) => toPayload(book.workId, choices.get(book.workId) ?? defaultChoice(book)))
  if (await create(items)) selected.value = new Set()
}

function handleEdit(workId: string, payload: EditBucketBookPayload) {
  void edit(workId, payload)
}

function handleHide(workId: string, hidden: boolean) {
  void hide(workId, hidden)
}

function setFilter(filter: BucketBookFilter) {
  show.value = filter
}

function previousPage() {
  page.value -= 1
}

function nextPage() {
  page.value += 1
}

function retry() {
  void load()
}

watch(settled, (value) => {
  query.value = value
})
watch(books, (items) => {
  const shown = new Set(items.map((book) => book.workId))
  selected.value = new Set([...selected.value].filter((workId) => shown.has(workId)))
  choices.clear()
})
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto w-full max-w-4xl space-y-4 px-4 py-6">
      <header class="space-y-1">
        <RouterLink :to="{ name: 'library', params: { id: libraryId } }" class="text-sm text-primary hover:underline">
          {{ libraryName ? t('bookSources.match.backTo', { library: libraryName }) : t('bookSources.match.back') }}
        </RouterLink>
        <h1 class="text-xl font-semibold text-foreground">{{ t('bookSources.create.title') }}</h1>
        <p class="text-sm text-muted-foreground">{{ t('bookSources.create.description') }}</p>
      </header>

      <section class="space-y-4 rounded-lg border border-border bg-card p-4">
        <BucketRunStatus
          v-if="status && scanning"
          running
          :done="status.scan.processed"
          :total="status.scan.total"
          :label="t('bookSources.create.scanProgress')"
          data-test="scan-status"
        >
          {{
            status.scan.total > 0
              ? t('bookSources.create.reading', { done: status.scan.processed, total: status.scan.total })
              : t('bookSources.create.listing')
          }}
        </BucketRunStatus>
        <template v-else-if="status">
          <p v-if="status.scan.error" class="text-sm text-destructive" role="alert">
            {{ t('bookSources.create.scanFailed', { reason: status.scan.error }) }}
          </p>
          <p v-if="status.scan.failed > 0" class="text-sm text-destructive">
            {{ t('bookSources.create.unread', { count: status.scan.failed }) }}
          </p>
          <p v-if="status.scan.truncated" class="text-sm text-muted-foreground">{{ t('bookSources.create.truncated') }}</p>
        </template>

        <div class="space-y-2">
          <label class="flex cursor-pointer items-start gap-2 text-sm text-foreground">
            <input v-model="options.allFormats" type="checkbox" class="mt-0.5 size-4 shrink-0 accent-primary" />
            {{ t('bookSources.create.allFormats') }}
          </label>
          <label class="flex cursor-pointer items-start gap-2 text-sm text-foreground">
            <input v-model="options.findDetails" type="checkbox" class="mt-0.5 size-4 shrink-0 accent-primary" />
            {{ t('bookSources.create.findDetails') }}
          </label>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <button
            type="button"
            :class="PRIMARY"
            :disabled="busy || creating || scanning || counts.clear === 0"
            data-test="create-clear"
            @click="createClear"
          >
            <Loader2 v-if="creating" class="size-4 motion-safe:animate-spin" aria-hidden="true" />
            <BookPlus v-else class="size-4" aria-hidden="true" />
            {{ t('bookSources.create.createClear', { count: counts.clear }) }}
          </button>
          <button type="button" :class="BUTTON" :disabled="busy || scanning" data-test="scan" @click="scan">
            <RefreshCw class="size-4" :class="scanning ? 'motion-safe:animate-spin' : ''" aria-hidden="true" />
            {{ t('bookSources.create.readAgain') }}
          </button>
        </div>
        <p class="text-xs text-muted-foreground">{{ t('bookSources.create.clearHint') }}</p>

        <div v-if="status && status.create.total > 0" class="flex flex-wrap items-center gap-3" data-test="create-status">
          <BucketRunStatus
            class="min-w-0 flex-1 basis-60"
            :running="creating"
            :done="status.create.processed"
            :total="status.create.total"
            :label="t('bookSources.create.createProgress')"
          >
            {{
              creating
                ? t('bookSources.create.running', { done: status.create.processed, total: status.create.total })
                : t('bookSources.create.finished')
            }}
            {{ outcomes }}
          </BucketRunStatus>
          <button v-if="creating" type="button" :class="BUTTON" :disabled="busy" @click="stop">{{ t('bookSources.create.stop') }}</button>
        </div>
        <p v-if="actionError" class="text-sm text-destructive" role="alert">{{ t('bookSources.create.actionFailed', { reason: actionError }) }}</p>
      </section>

      <div class="space-y-3">
        <div class="flex flex-wrap gap-2" role="group" :aria-label="t('bookSources.create.filters')">
          <button
            v-for="filter in FILTERS"
            :key="filter"
            type="button"
            class="min-h-10 rounded-full border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :class="show === filter ? 'border-primary bg-primary/10 text-primary' : 'border-input text-foreground hover:bg-muted'"
            :aria-pressed="show === filter"
            :data-test="`show-${filter}`"
            @click="setFilter(filter)"
          >
            {{ t(`bookSources.create.show.${filter}`, { count: counts[filter] }) }}
          </button>
        </div>
        <input
          v-model="typed"
          type="search"
          class="h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
          :aria-label="t('bookSources.create.search')"
          :placeholder="t('bookSources.create.search')"
        />
      </div>

      <div v-if="loadFailed" class="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
        {{ t('bookSources.create.loadFailed') }}
        <button type="button" class="min-h-9 rounded-md border border-input px-3 text-foreground" @click="retry">{{ t('common.retry') }}</button>
      </div>
      <p v-else-if="!result" class="text-sm text-muted-foreground" role="status">{{ t('common.loading') }}</p>
      <p v-else-if="books.length === 0" class="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
        {{
          scanning ? t('bookSources.create.listing') : query || show !== 'all' ? t('bookSources.create.emptyFilter') : t('bookSources.create.empty')
        }}
      </p>
      <template v-else>
        <div
          v-if="selectable.length > 0"
          class="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-2"
        >
          <label class="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-foreground">
            <input type="checkbox" class="size-5 accent-primary" :checked="allSelected" data-test="select-page" @change="togglePage" />
            {{ t('bookSources.create.selectPage') }}
          </label>
          <button type="button" :class="PRIMARY" :disabled="busy || selected.size === 0" data-test="create-selected" @click="createSelected">
            {{ t('bookSources.create.createSelected', { count: selected.size }) }}
          </button>
        </div>
        <ul class="divide-y divide-border rounded-lg border border-border bg-card" :aria-busy="loading">
          <BucketBookRow
            v-for="book in books"
            :key="book.workId"
            :book="book"
            :disabled="busy"
            :selected="selected.has(book.workId)"
            :choice="choices.get(book.workId) ?? defaultChoice(book)"
            @update:selected="setSelected(book.workId, $event)"
            @update:choice="setChoice(book.workId, $event)"
            @edit="handleEdit"
            @hide="handleHide"
          />
        </ul>
      </template>

      <nav v-if="pageCount > 1" class="flex items-center justify-center gap-3" :aria-label="t('bookSources.match.pages')">
        <button type="button" :class="BUTTON" :disabled="page <= 1 || loading" @click="previousPage">{{ t('bookSources.match.previous') }}</button>
        <span class="text-sm text-muted-foreground">{{ t('bookSources.match.page', { page, pages: pageCount }) }}</span>
        <button type="button" :class="BUTTON" :disabled="page >= pageCount || loading" @click="nextPage">{{ t('bookSources.match.next') }}</button>
      </nav>
    </div>
  </div>
</template>
