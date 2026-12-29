<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertCircle, LoaderCircle } from '@lucide/vue'
import type { BookCard, BookQuery, BooksPage } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useCollectionPermissions } from '../composables/useCollectionPermissions'
import { useCollections } from '../composables/useCollections'
import { collectionErrorMessage } from '../lib/collection-errors'
import { setFileAvailabilitySelection } from '@/features/book/lib/attached-file-filter'
import { api } from '@/lib/api'

const props = defineProps<{
  open: boolean
  collectionId: number
  collectionName: string
  libraryId?: number
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  added: []
}>()

const PAGE_SIZE = 20
const { t } = useI18n()
const { isPersonalLibrary } = useCollectionPermissions()
const { addBooksToCollection } = useCollections()
const books = ref<BookCard[]>([])
const queryInput = ref('')
const query = ref('')
const page = ref(0)
const total = ref(0)
const selectedBookIds = ref<number[]>([])
const loading = ref(false)
const loadFailed = ref(false)
const submitting = ref(false)
const submitError = ref<string | null>(null)
let requestSequence = 0

const isPersonal = computed(() => isPersonalLibrary(props.libraryId))
const canSubmit = computed(() => selectedBookIds.value.length > 0 && !loading.value && !submitting.value)
const selectedCountLabel = computed(() => t('collection.addBooksDialog.selectedCount', { count: selectedBookIds.value.length }))

async function loadBooks() {
  const requestId = ++requestSequence
  loading.value = true
  loadFailed.value = false
  books.value = []

  const bookQuery: BookQuery = {
    sort: [{ field: 'title', dir: 'asc' }],
    pagination: { page: page.value, size: PAGE_SIZE },
    ...(query.value ? { q: query.value } : {}),
    ...(isPersonal.value ? { filter: setFileAvailabilitySelection(undefined, 'withFiles') } : {}),
  }
  const endpoint = props.libraryId ? `/api/v1/libraries/${props.libraryId}/books` : '/api/v1/books/query'

  try {
    const response = await api(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bookQuery),
    })
    if (!response.ok) throw new Error('Failed to load books')
    const result = (await response.json()) as BooksPage
    if (requestId !== requestSequence) return
    books.value = result.items
    total.value = result.total
  } catch {
    if (requestId === requestSequence) {
      loadFailed.value = true
      total.value = 0
    }
  } finally {
    if (requestId === requestSequence) loading.value = false
  }
}

function handleSearchSubmit(event: SubmitEvent) {
  event.preventDefault()
  query.value = queryInput.value.trim()
  page.value = 0
  void loadBooks()
}

function handleRetryLoad() {
  void loadBooks()
}

function handlePreviousPage() {
  if (page.value === 0 || loading.value) return
  page.value -= 1
  void loadBooks()
}

function handleNextPage() {
  if ((page.value + 1) * PAGE_SIZE >= total.value || loading.value) return
  page.value += 1
  void loadBooks()
}

async function handleAddSelectedBooks() {
  if (!props.open || submitting.value || selectedBookIds.value.length === 0) return
  submitting.value = true
  submitError.value = null
  try {
    await addBooksToCollection(props.collectionId, { bookIds: [...selectedBookIds.value] })
    emit('added')
    emit('update:open', false)
  } catch (e) {
    submitError.value = collectionErrorMessage(e, t('collection.addBooksDialog.addFailed'), t)
  } finally {
    submitting.value = false
  }
}

function handleOpenChange(open: boolean) {
  emit('update:open', open)
}

watch(
  () => props.open,
  (open) => {
    requestSequence += 1
    if (!open) return
    queryInput.value = ''
    query.value = ''
    page.value = 0
    total.value = 0
    selectedBookIds.value = []
    submitError.value = null
    void loadBooks()
  },
)
</script>

<template>
  <Sheet :open="open" @update:open="handleOpenChange">
    <SheetContent
      side="bottom"
      class="max-h-[85vh] overflow-y-auto sm:inset-x-auto sm:left-1/2 sm:right-auto sm:w-full sm:max-w-2xl sm:-translate-x-1/2"
    >
      <SheetHeader>
        <SheetTitle>{{ t('collection.addBooksDialog.title') }}</SheetTitle>
        <SheetDescription>{{ t('collection.addBooksDialog.description', { name: collectionName }) }}</SheetDescription>
      </SheetHeader>

      <div class="space-y-4 px-4 pb-4">
        <p v-if="isPersonal" class="text-sm text-muted-foreground">{{ t('collection.personal.withFilesOnly') }}</p>
        <form class="flex gap-2" @submit="handleSearchSubmit">
          <Input
            v-model="queryInput"
            :aria-label="t('collection.addBooksDialog.searchLabel')"
            :placeholder="t('collection.addBooksDialog.searchPlaceholder')"
            class="min-w-0 flex-1"
          />
          <Button type="submit" :disabled="loading">{{ t('common.search') }}</Button>
        </form>

        <p class="text-sm text-muted-foreground" role="status">{{ selectedCountLabel }}</p>

        <p v-if="loading" class="py-6 text-center text-sm text-muted-foreground" role="status">
          <LoaderCircle :size="16" class="mr-2 inline animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {{ t('collection.addBooksDialog.loading') }}
        </p>
        <div v-else-if="loadFailed" class="flex flex-col items-center gap-3 py-6 text-center" role="alert">
          <AlertCircle :size="20" class="text-destructive" aria-hidden="true" />
          <p class="text-sm text-destructive">{{ t('collection.addBooksDialog.loadFailed') }}</p>
          <Button type="button" variant="outline" @click="handleRetryLoad">{{ t('common.retry') }}</Button>
        </div>
        <p v-else-if="books.length === 0" class="py-6 text-center text-sm text-muted-foreground">
          {{ t('collection.addBooksDialog.noResults') }}
        </p>
        <div v-else class="max-h-[45vh] space-y-2 overflow-y-auto">
          <label
            v-for="book in books"
            :key="book.id"
            class="flex min-h-12 cursor-pointer items-start gap-3 rounded-md border border-border p-3 hover:bg-muted/50"
          >
            <input
              v-model="selectedBookIds"
              type="checkbox"
              :value="book.id"
              class="mt-1 size-4 shrink-0 accent-primary"
              :aria-label="t('collection.following.selectBook', { title: book.title ?? t('collection.preview.unknownTitle') })"
            />
            <span class="min-w-0 flex-1">
              <span class="block break-words text-sm font-medium text-foreground">{{ book.title ?? t('collection.preview.unknownTitle') }}</span>
              <span v-if="book.authors.length" class="block break-words text-xs text-muted-foreground">{{ book.authors.join(', ') }}</span>
              <span v-if="book.seriesName" class="block break-words text-xs text-muted-foreground">
                {{ book.seriesName }}{{ book.seriesIndex != null ? ` #${book.seriesIndex}` : '' }}
              </span>
              <span class="block text-xs text-muted-foreground">
                {{ book.files.length ? t('collection.preview.existingWithFiles') : t('collection.preview.existingWithoutFiles') }}
              </span>
            </span>
          </label>
        </div>

        <div v-if="!loading && !loadFailed && total > PAGE_SIZE" class="flex justify-end gap-2">
          <Button type="button" variant="outline" :disabled="page === 0" @click="handlePreviousPage">{{ t('common.previous') }}</Button>
          <Button type="button" variant="outline" :disabled="(page + 1) * PAGE_SIZE >= total" @click="handleNextPage">
            {{ t('common.next') }}
          </Button>
        </div>

        <p v-if="submitError" class="text-sm text-destructive" role="alert">{{ submitError }}</p>

        <Button type="button" class="w-full" :disabled="!canSubmit" @click="handleAddSelectedBooks">
          {{ submitting ? t('collection.addBooksDialog.adding') : t('collection.addBooksDialog.addSelected') }}
        </Button>
      </div>
    </SheetContent>
  </Sheet>
</template>
