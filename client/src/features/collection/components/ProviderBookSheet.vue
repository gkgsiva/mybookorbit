<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookOpen, Check, LoaderCircle } from '@lucide/vue'
import { isSameName, type Collection, type MetadataCandidate } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useVirtualKeyboard } from '@/composables/useVirtualKeyboard'
import { useMetadataSearch, type SearchParams } from '@/features/book/composables/useMetadataSearch'
import { candidateKey } from '@/features/book/lib/metadata-match'
import { useAddProviderBook, type AddProviderBookState } from '../composables/useAddProviderBook'
import { useCollectionSourceName } from '../composables/useCollectionSourceName'
import { providerBookMismatch } from '../lib/provider-book'

const props = defineProps<{
  open: boolean
  libraryId: number
  /** The library, or the collection when one is given, that the books go to. */
  targetName: string
  collection?: Collection
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  /** Once, on closing, when anything was added. */
  added: []
}>()

const RESULTS_PER_PROVIDER = 20
const ISBN_PATTERN = /^(?:\d{9}[\dX]|\d{13})$/i
const SETTLED_STATES: ReadonlySet<AddProviderBookState> = new Set(['added', 'existing', 'duplicate'])

const { t } = useI18n()
const { keyboardHeight } = useVirtualKeyboard()
const { filteredResults, providers, isStreaming, hasSearched, interruptedProviders, loadProviders, search, cancel } = useMetadataSearch()
const { stateOf, add, reset } = useAddProviderBook()
const { sourceName, sourceFailed } = useCollectionSourceName(computed(() => (props.open ? props.collection : null)))

const queryInput = ref('')
const searched = ref(false)
const providersLoaded = ref(false)
const changed = ref(false)

const waitingForSource = computed(() => !!props.collection && props.collection.type !== 'custom' && sourceName.value === null)
const canSearch = computed(() => queryInput.value.trim() !== '' && !waitingForSource.value && providers.value.length > 0)
const interruptedNames = computed(() => interruptedProviders.value.map(({ provider }) => providerLabel(provider)).join(', '))
const rows = computed(() =>
  filteredResults.value.map((candidate) => {
    const mismatch = props.collection && sourceName.value ? providerBookMismatch(candidate, props.collection.type, sourceName.value) : null
    const state = stateOf(candidate)
    return {
      key: candidateKey(candidate),
      candidate,
      state,
      title: candidate.title ?? candidate.displayTitle ?? t('collection.preview.unknownTitle'),
      provider: providerLabel(candidate.provider),
      series: candidate.seriesName ? `${candidate.seriesName}${candidate.seriesIndex != null ? ` #${candidate.seriesIndex}` : ''}` : null,
      disabled: mismatch !== null || state === 'adding' || (state !== null && SETTLED_STATES.has(state)),
      actionLabel: actionLabel(state),
      note: noteFor(mismatch, state),
    }
  }),
)

function providerLabel(key: string): string {
  return providers.value.find((provider) => provider.key === key)?.label ?? key
}

function actionLabel(state: AddProviderBookState | null): string {
  if (state === 'adding' || state === 'added' || state === 'existing') return t(`collection.providerBooks.${state}`)
  return state === 'similar' ? t('collection.providerBooks.addAnyway') : t('collection.providerBooks.add')
}

function noteFor(mismatch: ReturnType<typeof providerBookMismatch>, state: AddProviderBookState | null): string | null {
  if (mismatch === 'author') return t('collection.providerBooks.notByAuthor', { name: sourceName.value ?? '' })
  if (mismatch === 'series') return t('collection.providerBooks.notInSeries', { name: sourceName.value ?? '' })
  if (state === 'similar' || state === 'duplicate' || state === 'failed') return t(`collection.providerBooks.${state}`)
  return null
}

function searchTerms(query: string): SearchParams {
  const isbn = query.replace(/[\s-]/g, '')
  if (ISBN_PATTERN.test(isbn)) return { isbn }
  const author = props.collection?.type === 'author' ? sourceName.value : null
  if (!author) return { title: query }
  return isSameName(query, author) ? { author } : { title: query, author }
}

async function runSearch() {
  if (!canSearch.value) return
  searched.value = true
  reset()
  await search({ ...searchTerms(queryInput.value.trim()), resultsPerProvider: RESULTS_PER_PROVIDER })
}

function handleSubmit(event: SubmitEvent) {
  event.preventDefault()
  void runSearch()
}

async function handleAdd(candidate: MetadataCandidate) {
  const state = await add(candidate, props.libraryId, props.collection)
  if (state === 'added' || state === 'existing') changed.value = true
}

function handleOpenChange(open: boolean) {
  emit('update:open', open)
}

watch(
  () => props.open,
  async (open) => {
    if (!open) {
      cancel()
      if (changed.value) emit('added')
      changed.value = false
      return
    }
    queryInput.value = ''
    searched.value = false
    providersLoaded.value = false
    reset()
    try {
      await loadProviders()
    } finally {
      providersLoaded.value = true
    }
  },
  { immediate: true },
)

watch(sourceName, (name) => {
  if (name && !queryInput.value) queryInput.value = name
})
</script>

<template>
  <Sheet :open="open" @update:open="handleOpenChange">
    <SheetContent
      side="bottom"
      class="max-h-[85vh] overflow-y-auto sm:inset-x-auto sm:left-1/2 sm:right-auto sm:w-full sm:max-w-2xl sm:-translate-x-1/2"
      :style="keyboardHeight > 0 ? { bottom: `${keyboardHeight}px` } : undefined"
    >
      <SheetHeader>
        <SheetTitle>{{ t('collection.providerBooks.title') }}</SheetTitle>
        <SheetDescription>{{ t('collection.providerBooks.description', { name: targetName }) }}</SheetDescription>
      </SheetHeader>

      <div class="space-y-4 px-4 pb-4">
        <form class="flex gap-2" @submit="handleSubmit">
          <Input
            v-model="queryInput"
            type="search"
            :aria-label="t('collection.providerBooks.searchLabel')"
            :placeholder="t('collection.providerBooks.searchPlaceholder')"
            class="min-w-0 flex-1"
          />
          <Button type="submit" :disabled="!canSearch">{{ t('common.search') }}</Button>
        </form>

        <p v-if="sourceFailed" class="text-sm text-destructive" role="alert">{{ t('collection.providerBooks.sourceFailed') }}</p>
        <p v-else-if="providersLoaded && providers.length === 0" class="text-sm text-muted-foreground" role="status">
          {{ t('collection.providerBooks.noProviders') }}
        </p>

        <p v-if="isStreaming" class="text-sm text-muted-foreground" role="status">
          <LoaderCircle :size="16" class="mr-2 inline animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {{ t('collection.providerBooks.searching') }}
        </p>
        <p v-if="searched && !isStreaming && interruptedNames" class="text-sm text-muted-foreground" role="status">
          {{ t('collection.providerBooks.interrupted', { names: interruptedNames }) }}
        </p>

        <p
          v-if="searched && hasSearched && !isStreaming && !interruptedNames && rows.length === 0"
          class="py-6 text-center text-sm text-muted-foreground"
          role="status"
        >
          {{ t('collection.providerBooks.noResults') }}
        </p>

        <ul v-if="searched && rows.length > 0" class="space-y-2">
          <li v-for="row in rows" :key="row.key" class="flex items-start gap-3 rounded-md border border-border p-3">
            <img v-if="row.candidate.coverUrl" :src="row.candidate.coverUrl" alt="" loading="lazy" class="h-20 w-14 shrink-0 rounded object-cover" />
            <div v-else class="flex h-20 w-14 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground" aria-hidden="true">
              <BookOpen :size="18" />
            </div>
            <div class="min-w-0 flex-1 text-xs text-muted-foreground">
              <p class="break-words text-sm font-medium text-foreground">{{ row.title }}</p>
              <p v-if="row.candidate.authors?.length" class="break-words">{{ row.candidate.authors.join(', ') }}</p>
              <p v-if="row.series" class="break-words">{{ row.series }}</p>
              <p>{{ row.provider }}{{ row.candidate.publishedYear ? ` · ${row.candidate.publishedYear}` : '' }}</p>
              <p v-if="row.note" class="mt-1" :class="row.state === 'failed' ? 'text-destructive' : 'text-foreground'" role="status">
                {{ row.note }}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              class="shrink-0"
              :disabled="row.disabled"
              :aria-label="`${row.actionLabel}: ${row.title}`"
              @click="handleAdd(row.candidate)"
            >
              <Check v-if="row.state === 'added' || row.state === 'existing'" :size="14" aria-hidden="true" />
              {{ row.actionLabel }}
            </Button>
          </li>
        </ul>
      </div>
    </SheetContent>
  </Sheet>
</template>
