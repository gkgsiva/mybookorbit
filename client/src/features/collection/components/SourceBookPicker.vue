<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { LoaderCircle } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import SourceBookRow from './SourceBookRow.vue'
import type { ChosenBook } from '../composables/useAddSourceBooks'
import { useSourceBooks } from '../composables/useSourceBooks'
import { groupSourceBooks, suggestedMatch, type BookSource, type SourceBook, type SourceBookGroup } from '../lib/source-books'

const props = defineProps<{ source: BookSource; libraryId: number }>()
const emit = defineEmits<{
  back: []
  /** Another author or series name, picked from the results. */
  rename: [name: string]
  chosen: [books: ChosenBook[], source: BookSource]
}>()

const FILTERS = ['all', 'inLibrary', 'notInLibrary'] as const
type Filter = (typeof FILTERS)[number]

const { t } = useI18n()
const {
  books,
  unnamedBooks,
  otherNames,
  providers,
  providersReady,
  interruptedProviders,
  searching,
  libraryLoading,
  libraryFailed,
  hasMoreLibraryBooks,
  matchFailed,
  open,
  searchOnline,
  loadMoreLibraryBooks,
  retryLibrary,
  retryMatching,
  resolvedSource,
} = useSourceBooks()

const filter = ref<Filter>('all')
const showUnnamed = ref(false)
const titleQuery = ref('')
const selectedKeys = reactive(new Set<string>())
const matchChoices = reactive(new Map<string, number | null>())

const allBooks = computed(() => {
  const all = [...books.value, ...unnamedBooks.value]
  return props.source.type === 'author' ? groupSourceBooks(all).flatMap((group) => group.books) : all
})
const listedBooks = computed(() => (showUnnamed.value || props.source.type === 'author' ? allBooks.value : books.value))
const shownBooks = computed(() =>
  listedBooks.value.filter((book) => filter.value === 'all' || (filter.value === 'inLibrary') === (book.bookId !== null)),
)
const groups = computed<SourceBookGroup[]>(() => {
  const all = { key: 'all', name: null, books: shownBooks.value }
  if (props.source.type === 'series') return [all]
  const grouped = groupSourceBooks(shownBooks.value)
  return grouped.some((group) => group.name !== null) ? grouped : [all]
})
const hasHeadings = computed(() => groups.value.some((group) => group.name !== null))
const chosenBooks = computed<ChosenBook[]>(() =>
  allBooks.value.filter((book) => selectedKeys.has(book.key)).map((book) => ({ book, bookId: book.bookId ?? matchIdOf(book) })),
)
const libraryCount = computed(() => chosenBooks.value.filter(({ bookId }) => bookId !== null).length)
const newCount = computed(() => chosenBooks.value.length - libraryCount.value)
const allShownSelected = computed(() => shownBooks.value.length > 0 && shownBooks.value.every((book) => selectedKeys.has(book.key)))
const interruptedNames = computed(() =>
  interruptedProviders.value.map(({ provider }) => providers.value.find(({ key }) => key === provider)?.label ?? provider).join(', '),
)
const isEmpty = computed(
  () => !searching.value && !libraryLoading.value && !libraryFailed.value && !matchFailed.value && shownBooks.value.length === 0,
)

function matchIdOf(book: SourceBook): number | null {
  if (book.status !== 'similar') return null
  return matchChoices.has(book.key) ? matchChoices.get(book.key)! : suggestedMatch(book)
}

function setSelected(book: SourceBook, value: boolean) {
  if (value) selectedKeys.add(book.key)
  else selectedKeys.delete(book.key)
}

function setMatchId(book: SourceBook, bookId: number | null) {
  matchChoices.set(book.key, bookId)
}

function toggleAllShown() {
  const value = !allShownSelected.value
  for (const book of shownBooks.value) setSelected(book, value)
}

function groupTitle(group: SourceBookGroup): string {
  return group.name ?? t('collection.preview.standaloneBooks')
}

function selectedInGroup(group: SourceBookGroup): number {
  return group.books.filter((book) => selectedKeys.has(book.key)).length
}

function toggleGroup(group: SourceBookGroup) {
  const value = selectedInGroup(group) < group.books.length
  for (const book of group.books) setSelected(book, value)
}

function setFilter(value: Filter) {
  filter.value = value
}

function toggleUnnamed() {
  showUnnamed.value = !showUnnamed.value
}

function handleTitleSearch(event: Event) {
  event.preventDefault()
  const title = titleQuery.value.trim()
  if (title && !searching.value) void searchOnline(title)
}

function handleRename(name: string) {
  emit('rename', name)
}

function handleRetryMatching() {
  void retryMatching()
}

function handleRetryLibrary() {
  void retryLibrary()
}

function handleLoadMore() {
  void loadMoreLibraryBooks()
}

function handleBack() {
  emit('back')
}

function handleNext() {
  emit('chosen', chosenBooks.value, resolvedSource() ?? props.source)
}

void open(props.source, props.libraryId)
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-3">
    <div class="flex flex-wrap items-center gap-2">
      <Button
        v-for="option in FILTERS"
        :key="option"
        type="button"
        size="sm"
        :variant="filter === option ? 'default' : 'outline'"
        :aria-pressed="filter === option"
        @click="setFilter(option)"
      >
        {{ t(`collection.sourceBooks.filter.${option}`) }}
      </Button>
      <Button type="button" size="sm" variant="ghost" class="ml-auto" :disabled="shownBooks.length === 0" @click="toggleAllShown">
        {{ allShownSelected ? t('collection.sourceBooks.clearAll') : t('collection.sourceBooks.selectAll') }}
      </Button>
    </div>

    <p v-if="searching || libraryLoading" class="text-sm text-muted-foreground" role="status">
      <LoaderCircle :size="16" class="mr-2 inline animate-spin motion-reduce:animate-none" aria-hidden="true" />
      {{ t('collection.sourceBooks.searching') }}
    </p>
    <p v-else-if="providersReady && providers.length === 0" class="text-sm text-muted-foreground" role="status">
      {{ t('collection.providerBooks.noProviders') }}
    </p>
    <p v-else-if="interruptedNames" class="text-sm text-muted-foreground" role="status">
      {{ t('collection.providerBooks.interrupted', { names: interruptedNames }) }}
    </p>
    <div v-if="libraryFailed" class="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
      {{ t('collection.sourceBooks.libraryFailed') }}
      <Button type="button" size="sm" variant="outline" @click="handleRetryLibrary">{{ t('common.retry') }}</Button>
    </div>
    <div v-if="matchFailed" class="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
      {{ t('collection.sourceBooks.matchFailed') }}
      <Button type="button" size="sm" variant="outline" @click="handleRetryMatching">{{ t('common.retry') }}</Button>
    </div>

    <div class="min-h-40 flex-1 overflow-y-auto">
      <p v-if="isEmpty" class="py-6 text-center text-sm text-muted-foreground" role="status">{{ t('collection.sourceBooks.empty') }}</p>
      <div v-if="shownBooks.length > 0" class="space-y-5">
        <section v-for="group in groups" :key="group.key">
          <label
            v-if="hasHeadings"
            class="sticky top-0 z-10 mb-2 flex cursor-pointer items-center gap-3 border-b border-border bg-background px-3 py-2 text-sm font-semibold text-foreground"
          >
            <input
              type="checkbox"
              class="size-4 shrink-0 accent-primary"
              :checked="selectedInGroup(group) === group.books.length"
              :indeterminate="selectedInGroup(group) > 0 && selectedInGroup(group) < group.books.length"
              :aria-label="t('collection.sourceBooks.selectGroup', { name: groupTitle(group) })"
              @change="toggleGroup(group)"
            />
            <span class="min-w-0 flex-1 break-words">{{ groupTitle(group) }}</span>
            <span class="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
              {{ t('collection.preview.bookCount', { count: group.books.length }) }}
            </span>
          </label>
          <ul class="space-y-2" :aria-label="hasHeadings ? groupTitle(group) : source.name">
            <SourceBookRow
              v-for="book in group.books"
              :key="book.key"
              :book="book"
              :selected="selectedKeys.has(book.key)"
              :match-id="matchIdOf(book)"
              @update:selected="(value: boolean) => setSelected(book, value)"
              @update:match-id="(value: number | null) => setMatchId(book, value)"
            />
          </ul>
        </section>
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        <Button v-if="hasMoreLibraryBooks" type="button" size="sm" variant="outline" :disabled="libraryLoading" @click="handleLoadMore">
          {{ t('collection.sourceBooks.loadMore') }}
        </Button>
        <Button v-if="unnamedBooks.length > 0" type="button" size="sm" variant="outline" :aria-pressed="showUnnamed" @click="toggleUnnamed">
          {{ showUnnamed ? t('collection.sourceBooks.hideUnnamed') : t('collection.sourceBooks.showUnnamed', { count: unnamedBooks.length }) }}
        </Button>
      </div>
      <div v-if="source.id === null && otherNames.length > 0 && !searching" class="mt-3">
        <p class="text-xs text-muted-foreground">{{ t('collection.sourceBooks.otherNames') }}</p>
        <div class="mt-1 flex flex-wrap gap-2">
          <Button v-for="name in otherNames" :key="name" type="button" size="sm" variant="outline" @click="handleRename(name)">{{ name }}</Button>
        </div>
      </div>
    </div>

    <form v-if="providers.length > 0" class="flex gap-2" @submit="handleTitleSearch">
      <Input
        v-model="titleQuery"
        type="search"
        :aria-label="t('collection.sourceBooks.missingLabel')"
        :placeholder="t('collection.sourceBooks.missingLabel')"
        class="min-w-0 flex-1"
      />
      <Button type="submit" variant="outline" :disabled="searching || !titleQuery.trim()">{{ t('common.search') }}</Button>
    </form>

    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      <p class="text-xs text-muted-foreground" role="status">
        {{ t('collection.sourceBooks.selection', { library: libraryCount, created: newCount }) }}
      </p>
      <div class="ml-auto flex gap-2">
        <Button type="button" variant="outline" @click="handleBack">{{ t('common.back') }}</Button>
        <Button type="button" @click="handleNext">
          {{ chosenBooks.length > 0 ? t('collection.sourceBooks.next') : t('collection.sourceBooks.nextWithout') }}
        </Button>
      </div>
    </div>
  </div>
</template>
