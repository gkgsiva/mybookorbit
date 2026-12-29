<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Library, LoaderCircle, Plus } from '@lucide/vue'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import CollectionMembershipList from './CollectionMembershipList.vue'
import { useCollectionPermissions } from '../composables/useCollectionPermissions'
import { useCollections } from '../composables/useCollections'
import { collectionErrorMessage } from '../lib/collection-errors'
import { useAddProviderBook } from '../composables/useAddProviderBook'
import { useCollectionSourceName } from '../composables/useCollectionSourceName'
import { providerBookMismatch } from '../lib/provider-book'
import IconPicker from '@/components/IconPicker.vue'
import {
  PERSONAL_COLLECTIONS_PER_LIBRARY,
  PERSONAL_COLLECTION_MAX_BOOKS,
  type BookCard,
  type BookSelectionPayload,
  type Collection,
} from '@bookorbit/types'
import { useVirtualKeyboard } from '@/composables/useVirtualKeyboard'
import { entityCount } from '@/lib/entity-count'
import { useLibraries } from '@/features/library/composables/useLibraries'
import { useMetadataSearch } from '@/features/book/composables/useMetadataSearch'
import type { MetadataCandidate } from '@bookorbit/types'
import { api } from '@/lib/api'

const props = defineProps<{
  open: boolean
  selectionPayload: BookSelectionPayload
  selectedCount?: number
  initialLibraryId?: number
  initialCollectionId?: number
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  done: []
}>()

const { fetchCollectionsWithMembership, createCollection, addBooksToCollection, removeBooksFromCollection } = useCollections()
const { libraries, fetchLibraries } = useLibraries()
const { keyboardHeight } = useVirtualKeyboard()
const { t } = useI18n()
const { canEditAnyLibrary, canEditLibrary, isPersonalLibrary } = useCollectionPermissions()
const previewBookGroups = computed(() => {
  const groups = new Map<string, { name: string; books: BookCard[] }>()
  for (const book of previewEntityBooks.value) {
    const name = book.seriesName?.trim() || t('collection.preview.standaloneBooks')
    const key = book.seriesName?.trim().toLocaleLowerCase() || 'standalone'
    const group = groups.get(key) ?? { name, books: [] }
    group.books.push(book)
    groups.set(key, group)
  }
  return [...groups.values()]
})

const localCollections = ref<Collection[]>([])
const changedCollectionIds = ref<Set<number>>(new Set())
const newName = ref('')
const newIcon = ref('')
const creating = ref(false)
const mutatingCollectionId = ref<number | null>(null)
const selectedLibraryId = ref<number | null>(null)
const previewMode = ref<'book' | 'author' | 'series'>('book')
const previewQuery = ref('')
const previewPage = ref(0)
const previewItems = ref<Array<{ id: number; name: string; bookCount?: number; authors?: string[] }>>([])
const previewLoading = ref(false)
const previewError = ref<string | null>(null)
const previewTotal = ref(0)
const previewCollectionId = ref<number | null>(null)
const existingBooks = ref<Array<{ id: number; title: string | null; libraryId: number; libraryName: string; hasFiles: boolean }>>([])
const previewEntityBooks = ref<BookCard[]>([])
const previewSelectedKeys = ref<Set<string>>(new Set())
const previewExcludedKeys = ref<Set<string>>(new Set())
const previewSelectedEntityId = ref<number | null>(null)
const previewEntityPage = ref(0)
const previewEntityTotal = ref(0)
const previewSelectAllDiscovered = ref(false)
const previewAdding = ref(false)
const previewFailedBookIds = ref<number[]>([])
const previewProgress = ref<{ total: number; processed: number } | null>(null)
const previewResult = ref<{
  selected: number
  added: number
  reused: number
  alreadyInCollection: number
  skipped: number
  ambiguous: number
} | null>(null)
const metadataSearch = useMetadataSearch()
const providerBooks = useAddProviderBook()
const previewCollection = computed(() => localCollections.value.find((collection) => collection.id === previewCollectionId.value) ?? null)
const { sourceName: previewSourceName } = useCollectionSourceName(previewCollection)
const canAddOtherBooks = computed(() => (selectedLibraryId.value === null ? canEditAnyLibrary.value : canEditLibrary(selectedLibraryId.value)))
const DISCOVERY_BOOKS_PAGE_SIZE = 100
const DISCOVERY_BATCH_SIZE = 100

function selectionCount(): number {
  const bookIds = props.selectionPayload.bookIds
  return props.selectedCount ?? (Array.isArray(bookIds) ? bookIds.length : 0)
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      changedCollectionIds.value = new Set()
      mutatingCollectionId.value = null
      selectedLibraryId.value = props.initialLibraryId ?? props.selectionPayload.query?.libraryId ?? null
      void fetchLibraries()
      void metadataSearch.loadProviders()
      try {
        localCollections.value = await fetchCollectionsWithMembership(props.selectionPayload)
        previewCollectionId.value =
          localCollections.value.find((collection) => collection.id === props.initialCollectionId)?.id ??
          localCollections.value.find((collection) => collection.libraryId === selectedLibraryId.value)?.id ??
          null
        const initialCollection = localCollections.value.find((collection) => collection.id === props.initialCollectionId)
        if (initialCollection?.type === 'author') {
          previewMode.value = 'author'
          previewQuery.value = initialCollection.name
        } else if (initialCollection?.type === 'series') {
          previewMode.value = 'series'
          previewQuery.value = initialCollection.name
        } else {
          previewMode.value = 'book'
          previewQuery.value = ''
        }
      } catch {
        toast.error(t('collection.addToSheet.loadFailed'))
      }
    }
  },
  { immediate: true },
)

function setPreviewMode(mode: 'book' | 'author' | 'series') {
  previewMode.value = mode
  previewPage.value = 0
  previewItems.value = []
  previewEntityBooks.value = []
  previewSelectedKeys.value = new Set()
  previewExcludedKeys.value = new Set()
  previewSelectedEntityId.value = null
  previewEntityPage.value = 0
  previewEntityTotal.value = 0
  previewSelectAllDiscovered.value = false
  previewFailedBookIds.value = []
  previewProgress.value = null
  previewResult.value = null
  previewError.value = null
  previewTotal.value = 0
}

function handlePreviewMode(mode: 'book' | 'author' | 'series') {
  setPreviewMode(mode)
}

function handlePreviewModeBook() {
  handlePreviewMode('book')
}

function handlePreviewModeAuthor() {
  handlePreviewMode('author')
}

function handlePreviewModeSeries() {
  handlePreviewMode('series')
}

function handlePreviewEnter() {
  void searchPreview()
}

function discoveredBookKey(book: BookCard): string {
  return String(book.id)
}

function toggleDiscoveredBook(book: BookCard) {
  const key = discoveredBookKey(book)
  if (previewSelectAllDiscovered.value) {
    const excluded = new Set(previewExcludedKeys.value)
    if (excluded.has(key)) excluded.delete(key)
    else excluded.add(key)
    previewExcludedKeys.value = excluded
  } else {
    const selected = new Set(previewSelectedKeys.value)
    if (selected.has(key)) selected.delete(key)
    else selected.add(key)
    previewSelectedKeys.value = selected
  }
}

function selectAllVisibleDiscoveredBooks() {
  const keys = previewEntityBooks.value.map(discoveredBookKey)
  if (previewSelectAllDiscovered.value) {
    const excluded = new Set(previewExcludedKeys.value)
    keys.forEach((key) => excluded.delete(key))
    previewExcludedKeys.value = excluded
  } else {
    previewSelectedKeys.value = new Set([...previewSelectedKeys.value, ...keys])
  }
}

function deselectAllDiscoveredBooks() {
  previewSelectedKeys.value = new Set()
  previewExcludedKeys.value = new Set()
  previewSelectAllDiscovered.value = false
}

function selectAllDiscoveredBooks() {
  previewSelectedKeys.value = new Set()
  previewExcludedKeys.value = new Set()
  previewSelectAllDiscovered.value = true
}

function discoveredSelectionCount(): number {
  return previewSelectAllDiscovered.value ? Math.max(0, previewEntityTotal.value - previewExcludedKeys.value.size) : previewSelectedKeys.value.size
}

async function searchPreview() {
  const query = previewQuery.value.trim()
  if (!query || selectedLibraryId.value == null) return
  previewLoading.value = true
  previewError.value = null
  previewEntityBooks.value = []
  previewSelectedKeys.value = new Set()
  previewExcludedKeys.value = new Set()
  previewSelectAllDiscovered.value = false
  previewEntityPage.value = 0
  previewEntityTotal.value = 0
  previewFailedBookIds.value = []
  previewProgress.value = null
  previewResult.value = null
  try {
    if (previewMode.value === 'book') {
      await metadataSearch.search({ title: query, resultsPerProvider: 20 })
      const existingResponse = await api(`/api/v1/books/search?q=${encodeURIComponent(query)}&limit=20`)
      if (existingResponse.ok) {
        existingBooks.value = (await existingResponse.json()) as typeof existingBooks.value
      }
      previewItems.value = []
      previewTotal.value = metadataSearch.results.value.length
    } else {
      const endpoint =
        previewMode.value === 'author'
          ? `/api/v1/authors?libraryId=${selectedLibraryId.value}&q=${encodeURIComponent(query)}&page=${previewPage.value}&size=20`
          : `/api/v1/series?libraryId=${selectedLibraryId.value}&q=${encodeURIComponent(query)}&page=${previewPage.value}&size=20`
      const response = await api(endpoint)
      if (!response.ok) throw new Error('Preview search failed')
      const data = (await response.json()) as {
        items: Array<{ id: number; name: string; bookCount?: number; authors?: string[] }>
        total?: number
      }
      previewItems.value = data.items ?? []
      previewTotal.value = data.total ?? previewItems.value.length
    }
  } catch {
    previewError.value = t('collection.addToSheet.previewFailed')
  } finally {
    previewLoading.value = false
  }
}

function nextPreviewPage() {
  if ((previewPage.value + 1) * 20 >= previewTotal.value) return
  previewPage.value += 1
  void searchPreview()
}

function previousPreviewPage() {
  if (previewPage.value === 0) return
  previewPage.value -= 1
  void searchPreview()
}

async function loadPreviewEntityBooks(item: { id: number; name: string }, page = 0) {
  if (selectedLibraryId.value == null) return
  previewLoading.value = true
  previewError.value = null
  if (previewSelectedEntityId.value !== item.id) {
    previewEntityBooks.value = []
    previewSelectedKeys.value = new Set()
    previewExcludedKeys.value = new Set()
    previewSelectAllDiscovered.value = false
    previewFailedBookIds.value = []
    previewProgress.value = null
  }
  previewSelectedEntityId.value = item.id
  try {
    const endpoint =
      previewMode.value === 'author'
        ? `/api/v1/authors/${item.id}/books?libraryId=${selectedLibraryId.value}&page=${page}&size=${DISCOVERY_BOOKS_PAGE_SIZE}&sort=publishedYear&order=asc`
        : `/api/v1/series/${item.id}/books?libraryId=${selectedLibraryId.value}&page=${page}&size=${DISCOVERY_BOOKS_PAGE_SIZE}&sort=seriesIndex&order=asc`
    const response = await api(endpoint)
    if (!response.ok) throw new Error('Failed to load discovered books')
    const data = (await response.json()) as { items?: BookCard[]; total?: number; bookTotal?: number }
    previewEntityBooks.value = data.items ?? []
    previewEntityTotal.value = data.bookTotal ?? data.total ?? previewEntityBooks.value.length
    previewEntityPage.value = page
  } catch {
    previewError.value = t('collection.addToSheet.previewFailed')
  } finally {
    previewLoading.value = false
  }
}

function handleLoadPreviewEntity(item: { id: number; name: string }) {
  void loadPreviewEntityBooks(item)
}

function handleSelectAllVisible() {
  selectAllVisibleDiscoveredBooks()
}

function handleDeselectAll() {
  deselectAllDiscoveredBooks()
}

function isPreviewCollectionCompatible(collection: Collection): boolean {
  if (collection.libraryId !== selectedLibraryId.value) return false
  if (collection.type === 'custom' || previewMode.value === 'book') return true
  if (previewMode.value === 'author') return collection.type === 'author' && collection.authorId === previewSelectedEntityId.value
  if (previewMode.value === 'series') return collection.type === 'series' && collection.seriesId === previewSelectedEntityId.value
  return false
}

function isSelectedPreviewCollectionCompatible(): boolean {
  return previewCollection.value !== null && isPreviewCollectionCompatible(previewCollection.value)
}

function newPreviewResult(selected: number) {
  return { selected, added: 0, reused: 0, alreadyInCollection: 0, skipped: 0, ambiguous: 0 }
}

async function submitDiscoveredBookBatch(bookIds: number[]): Promise<boolean> {
  if (previewCollectionId.value == null || selectedLibraryId.value == null || bookIds.length === 0) return false
  const source = previewMode.value === 'author' ? { authorId: previewSelectedEntityId.value } : { seriesId: previewSelectedEntityId.value }
  try {
    const response = await api(`/api/v1/collections/${previewCollectionId.value}/discover-books`, {
      method: 'POST',
      body: JSON.stringify({ libraryId: selectedLibraryId.value, ...source, bookIds }),
    })
    if (!response.ok) throw new Error('Bulk discovery addition failed')
    const result = (await response.json()) as NonNullable<typeof previewResult.value>
    const current = previewResult.value ?? newPreviewResult(previewProgress.value?.total ?? bookIds.length)
    current.added += result.added
    current.reused += result.reused
    current.alreadyInCollection += result.alreadyInCollection
    current.skipped += result.skipped
    current.ambiguous += result.ambiguous
    previewResult.value = { ...current }
    return true
  } catch {
    previewFailedBookIds.value = [...new Set([...previewFailedBookIds.value, ...bookIds])]
    return false
  }
}

async function addSelectedBookIds(bookIds: number[], retry = false) {
  if (bookIds.length === 0) return
  previewAdding.value = true
  previewError.value = null
  if (!retry) {
    previewResult.value = newPreviewResult(bookIds.length)
    previewProgress.value = { total: bookIds.length, processed: 0 }
    previewFailedBookIds.value = []
  }
  const total = previewProgress.value?.total ?? bookIds.length
  let processed = retry ? Math.max(0, total - bookIds.length) : 0
  try {
    for (let index = 0; index < bookIds.length; index += DISCOVERY_BATCH_SIZE) {
      const batch = bookIds.slice(index, index + DISCOVERY_BATCH_SIZE)
      await submitDiscoveredBookBatch(batch)
      processed += batch.length
      previewProgress.value = { total, processed: Math.min(processed, total) }
    }
    if (bookIds.length > previewFailedBookIds.value.length) {
      toast.success(t('collection.preview.addSelected', { count: bookIds.length - previewFailedBookIds.value.length }))
      emit('done')
    }
  } finally {
    previewAdding.value = false
  }
}

async function fetchDiscoveredPage(page: number): Promise<BookCard[] | null> {
  if (previewSelectedEntityId.value == null || selectedLibraryId.value == null) return null
  const endpoint =
    previewMode.value === 'author'
      ? `/api/v1/authors/${previewSelectedEntityId.value}/books?libraryId=${selectedLibraryId.value}&page=${page}&size=${DISCOVERY_BOOKS_PAGE_SIZE}&sort=publishedYear&order=asc`
      : `/api/v1/series/${previewSelectedEntityId.value}/books?libraryId=${selectedLibraryId.value}&page=${page}&size=${DISCOVERY_BOOKS_PAGE_SIZE}&sort=seriesIndex&order=asc`
  const response = await api(endpoint)
  if (!response.ok) throw new Error('Failed to load discovered books')
  const data = (await response.json()) as { items?: BookCard[] }
  return data.items ?? []
}

async function addDiscoveredEntityBooks() {
  if (previewCollectionId.value == null || selectedLibraryId.value == null || !discoveredSelectionCount()) return
  const selectedIds = previewSelectAllDiscovered.value
    ? null
    : [...previewSelectedKeys.value].map(Number).filter((id) => Number.isInteger(id) && id > 0)
  const total = discoveredSelectionCount()
  if (selectedIds) {
    await addSelectedBookIds(selectedIds)
    return
  }

  previewAdding.value = true
  previewError.value = null
  previewResult.value = newPreviewResult(total)
  previewProgress.value = { total, processed: 0 }
  previewFailedBookIds.value = []
  let processed = 0
  try {
    const pageCount = Math.ceil(previewEntityTotal.value / DISCOVERY_BOOKS_PAGE_SIZE)
    for (let page = 0; page < pageCount; page += 1) {
      const books = await fetchDiscoveredPage(page)
      if (!books) throw new Error('Failed to load discovered books')
      const ids = books.map((book) => book.id).filter((id) => !previewExcludedKeys.value.has(String(id)))
      for (let index = 0; index < ids.length; index += DISCOVERY_BATCH_SIZE) {
        const batch = ids.slice(index, index + DISCOVERY_BATCH_SIZE)
        await submitDiscoveredBookBatch(batch)
        processed += batch.length
        previewProgress.value = { total, processed }
      }
    }
    if (total > previewFailedBookIds.value.length) {
      toast.success(t('collection.preview.addSelected', { count: total - previewFailedBookIds.value.length }))
      emit('done')
    }
  } catch {
    previewError.value = t('collection.addToSheet.previewFailed')
  } finally {
    previewAdding.value = false
  }
}

function handleAddDiscoveredEntityBooks() {
  void addDiscoveredEntityBooks()
}

async function retryFailedDiscoveredBooks() {
  if (!previewFailedBookIds.value.length || previewAdding.value) return
  const retryIds = [...previewFailedBookIds.value]
  previewFailedBookIds.value = []
  await addSelectedBookIds(retryIds, true)
}

function handleRetryFailedDiscoveredBooks() {
  void retryFailedDiscoveredBooks()
}

function handleSelectAllDiscovered() {
  selectAllDiscoveredBooks()
}

function handleNextDiscoveredPage() {
  if ((previewEntityPage.value + 1) * DISCOVERY_BOOKS_PAGE_SIZE >= previewEntityTotal.value) return
  if (previewSelectedEntityId.value != null) {
    void loadPreviewEntityBooks({ id: previewSelectedEntityId.value, name: '' }, previewEntityPage.value + 1)
  }
}

function handlePreviousDiscoveredPage() {
  if (previewEntityPage.value === 0) return
  if (previewSelectedEntityId.value != null) {
    void loadPreviewEntityBooks({ id: previewSelectedEntityId.value, name: '' }, previewEntityPage.value - 1)
  }
}

function existingMatch(candidate: MetadataCandidate) {
  const title = candidate.title?.trim().toLowerCase()
  if (!title) return null
  return existingBooks.value.find((book) => book.title?.trim().toLowerCase() === title && book.libraryId === selectedLibraryId.value) ?? null
}

function candidateMismatch(candidate: MetadataCandidate): string | null {
  const collection = previewCollection.value
  if (!collection || !previewSourceName.value) return null
  const mismatch = providerBookMismatch(candidate, collection.type, previewSourceName.value)
  if (!mismatch) return null
  return t(`collection.providerBooks.${mismatch === 'author' ? 'notByAuthor' : 'notInSeries'}`, { name: previewSourceName.value })
}

function canAddCandidate(candidate: MetadataCandidate): boolean {
  if (!isSelectedPreviewCollectionCompatible() || providerBooks.stateOf(candidate) === 'adding') return false
  return previewCollection.value?.type === 'custom' || (previewSourceName.value !== null && candidateMismatch(candidate) === null)
}

async function handleAddPreviewCandidate(candidate: MetadataCandidate) {
  if (!canAddCandidate(candidate) || selectedLibraryId.value == null) return
  const state = await providerBooks.add(candidate, selectedLibraryId.value, previewCollection.value)
  if (state === 'similar' || state === 'duplicate') {
    toast.error(t('collection.preview.resultReview', { count: 1 }))
    return
  }
  if (state === 'failed') {
    toast.error(t('collection.addToSheet.addFailed'))
    return
  }
  toast.success(state === 'existing' ? t('collection.preview.resultAlready', { count: 1 }) : t('collection.providerBooks.added'))
  emit('done')
}

function membershipCount(collection: Collection): number {
  const count = collection.memberCount ?? 0
  return Math.max(0, Math.min(selectionCount(), count))
}

function isFullyAdded(collection: Collection): boolean {
  const total = selectionCount()
  return total > 0 && membershipCount(collection) === total
}

function partialCount(collection: Collection): number {
  return membershipCount(collection)
}

function justAdded(collection: Collection): boolean {
  return changedCollectionIds.value.has(collection.id) && isFullyAdded(collection)
}

function memberCountAfterAdding(collection: Collection, skipped: number): number {
  return Math.max(membershipCount(collection), selectionCount() - skipped)
}

function announceSkipped(count: number) {
  if (count > 0) toast.info(t('collection.personal.skipped', { count }))
}

function membershipLabel(collection: Collection): string {
  const total = selectionCount()
  if (isFullyAdded(collection)) {
    if (justAdded(collection)) return total === 1 ? t('collection.addToSheet.added') : t('collection.addToSheet.allAdded', { total })
    return total === 1 ? t('collection.addToSheet.inCollection') : t('collection.addToSheet.allInCollection', { total })
  }
  const partial = partialCount(collection)
  if (partial > 0) return t('collection.addToSheet.partialInCollection', { partial, total })
  return t('collection.addToSheet.bookCount', { count: entityCount(collection) ?? 0 })
}

function markCollectionChanged(collectionId: number): void {
  changedCollectionIds.value = new Set([...changedCollectionIds.value, collectionId])
}

async function handleCreate() {
  const name = newName.value.trim()
  const icon = newIcon.value.trim()
  if (!name || !icon || selectedLibraryId.value == null) return
  creating.value = true
  try {
    const collection = await createCollection(name, icon, undefined, undefined, selectedLibraryId.value, 'custom')
    newName.value = ''
    newIcon.value = ''
    localCollections.value = [...localCollections.value, { ...collection, memberCount: 0 }]
    try {
      const { skippedBookCount = 0 } = await addBooksToCollection(collection.id, props.selectionPayload)
      const total = selectionCount() - skippedBookCount
      localCollections.value = localCollections.value.map((c) => (c.id === collection.id ? { ...c, memberCount: total } : c))
      markCollectionChanged(collection.id)
      toast.success(t('collection.addToSheet.createdAndAdded', { name: collection.name, count: total }))
      announceSkipped(skippedBookCount)
    } catch (e) {
      toast.error(collectionErrorMessage(e, t('collection.addToSheet.createdButAddFailed', { name: collection.name }), t))
    }
  } catch (e) {
    toast.error(collectionErrorMessage(e, t('collection.addToSheet.createFailed'), t))
  } finally {
    creating.value = false
  }
}

async function handleAddTo(collection: Collection) {
  const total = selectionCount()
  if (isFullyAdded(collection) || total === 0 || mutatingCollectionId.value === collection.id) return
  mutatingCollectionId.value = collection.id
  try {
    const { skippedBookCount = 0 } = await addBooksToCollection(collection.id, props.selectionPayload)
    markCollectionChanged(collection.id)
    const members = memberCountAfterAdding(collection, skippedBookCount)
    localCollections.value = localCollections.value.map((c) => (c.id === collection.id ? { ...c, memberCount: members } : c))
    const alreadyHad = membershipCount(collection)
    const added = members - alreadyHad
    const msg =
      alreadyHad > 0
        ? t('collection.addToSheet.addedNewWithExisting', { count: added, name: collection.name, alreadyHad })
        : t('collection.addToSheet.addedToCollection', { count: members, name: collection.name })
    toast.success(msg)
    announceSkipped(skippedBookCount)
  } catch (e) {
    toast.error(collectionErrorMessage(e, t('collection.addToSheet.addFailed'), t))
  } finally {
    mutatingCollectionId.value = null
  }
}

async function handleRemoveFrom(collection: Collection) {
  const total = selectionCount()
  if (!isFullyAdded(collection) || total === 0 || mutatingCollectionId.value === collection.id) return
  mutatingCollectionId.value = collection.id
  try {
    await removeBooksFromCollection(collection.id, props.selectionPayload)
    markCollectionChanged(collection.id)
    localCollections.value = localCollections.value.map((c) => (c.id === collection.id ? { ...c, memberCount: 0 } : c))
    toast.success(t('collection.addToSheet.removedFromCollection', { count: total, name: collection.name }))
  } catch {
    toast.error(t('collection.addToSheet.removeFailed'))
  } finally {
    mutatingCollectionId.value = null
  }
}

async function handleCollectionAction(collection: Collection) {
  if (isFullyAdded(collection)) {
    await handleRemoveFrom(collection)
    return
  }
  await handleAddTo(collection)
}

function handleDone() {
  if (changedCollectionIds.value.size > 0) emit('done')
  emit('update:open', false)
}

function handleOutsideInteraction(e: Event) {
  const target = (e as CustomEvent).detail?.originalEvent?.target as Element | null
  if (target?.closest('[data-icon-picker-panel]')) e.preventDefault()
}

function handleFocusOut(e: FocusEvent) {
  const related = e.relatedTarget as Element | null
  if (related?.closest?.('[data-icon-picker-panel]')) {
    e.stopPropagation()
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="emit('update:open', $event)">
    <SheetContent
      side="bottom"
      class="max-h-[80vh] overflow-y-auto sm:inset-x-auto sm:right-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-lg sm:rounded-t-lg"
      :style="keyboardHeight > 0 ? { bottom: `${keyboardHeight}px` } : undefined"
      @pointer-down-outside="handleOutsideInteraction"
      @focus-outside="handleOutsideInteraction"
      @interact-outside="handleOutsideInteraction"
      @focusout="handleFocusOut"
    >
      <SheetHeader>
        <SheetTitle class="flex items-center gap-2">
          <Library :size="16" />
          {{ t('collection.addToSheet.title') }}
        </SheetTitle>
        <SheetDescription class="sr-only">{{ t('collection.addToSheet.description') }}</SheetDescription>
      </SheetHeader>

      <div class="px-4 pb-4 space-y-4">
        <p class="text-xs text-muted-foreground animate-fade-up">
          {{ t('collection.addToSheet.selectedCount', { count: selectionCount() }) }}
        </p>

        <div v-if="canAddOtherBooks" class="space-y-3 border-b border-border pb-4">
          <div class="flex gap-2">
            <button type="button" class="h-8 px-3 rounded-md text-sm border border-input" @click="handlePreviewModeBook">
              {{ t('collection.preview.book') }}
            </button>
            <button type="button" class="h-8 px-3 rounded-md text-sm border border-input" @click="handlePreviewModeAuthor">
              {{ t('collection.preview.author') }}
            </button>
            <button type="button" class="h-8 px-3 rounded-md text-sm border border-input" @click="handlePreviewModeSeries">
              {{ t('collection.preview.series') }}
            </button>
          </div>
          <div class="flex gap-2">
            <Input
              v-model="previewQuery"
              :placeholder="t('collection.preview.searchPlaceholder')"
              class="flex-1"
              @keydown.enter="handlePreviewEnter"
            />
            <Button :disabled="!previewQuery.trim() || selectedLibraryId == null || previewLoading" @click="searchPreview">
              {{ previewLoading ? t('collection.preview.loading') : t('collection.preview.search') }}
            </Button>
          </div>
          <select v-model="previewCollectionId" class="h-9 w-full rounded-md border border-input bg-background text-foreground text-sm px-3">
            <option :value="null" disabled>{{ t('collection.dialog.selectCollection') }}</option>
            <option
              v-for="collection in localCollections"
              :key="collection.id"
              :value="collection.id"
              :disabled="!isPreviewCollectionCompatible(collection)"
            >
              {{ collection.name }}
            </option>
          </select>

          <div v-if="previewMode === 'book'" class="space-y-2">
            <div
              v-for="candidate in metadataSearch.results.value"
              :key="`${candidate.provider}:${candidate.providerId}`"
              class="flex gap-3 rounded-md border border-border p-3"
            >
              <img v-if="candidate.coverUrl" :src="candidate.coverUrl" alt="" class="h-20 w-14 rounded object-cover" />
              <div class="min-w-0 flex-1">
                <p class="text-sm font-medium">{{ candidate.title ?? candidate.displayTitle ?? t('collection.preview.unknownTitle') }}</p>
                <p v-if="candidate.authors?.length" class="text-xs text-muted-foreground">{{ candidate.authors.join(', ') }}</p>
                <p v-if="candidate.seriesName" class="text-xs text-muted-foreground">
                  {{ candidate.seriesName }}{{ candidate.seriesIndex != null ? ` #${candidate.seriesIndex}` : '' }}
                </p>
                <p v-if="candidate.publishedYear" class="text-xs text-muted-foreground">{{ candidate.publishedYear }}</p>
                <p v-if="candidate.description" class="mt-1 line-clamp-2 text-xs">{{ candidate.description }}</p>
                <p class="mt-1 text-xs">
                  {{
                    existingMatch(candidate)
                      ? existingMatch(candidate)?.hasFiles
                        ? t('collection.preview.existingWithFiles')
                        : t('collection.preview.existingWithoutFiles')
                      : t('collection.preview.notInLibrary')
                  }}
                </p>
                <p v-if="candidateMismatch(candidate)" class="mt-1 text-xs">{{ candidateMismatch(candidate) }}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  class="mt-2"
                  :disabled="!canAddCandidate(candidate)"
                  @click="handleAddPreviewCandidate(candidate)"
                >
                  {{ t('collection.preview.addIndividual') }}
                </Button>
              </div>
            </div>
          </div>

          <div v-else class="space-y-2">
            <button
              v-for="item in previewItems"
              :key="item.id"
              type="button"
              class="w-full rounded-md border border-border p-3 text-left"
              @click="handleLoadPreviewEntity(item)"
            >
              <p class="text-sm font-medium">{{ item.name }}</p>
              <p v-if="item.authors?.length" class="text-xs text-muted-foreground">{{ item.authors.join(', ') }}</p>
              <p v-if="item.bookCount != null" class="text-xs text-muted-foreground">
                {{ t('collection.preview.bookCount', { count: item.bookCount }) }}
              </p>
            </button>
            <div v-if="previewTotal > 20" class="flex justify-end gap-2">
              <Button :disabled="previewPage === 0" variant="outline" @click="previousPreviewPage">{{ t('common.previous') }}</Button>
              <Button :disabled="(previewPage + 1) * 20 >= previewTotal" variant="outline" @click="nextPreviewPage">{{ t('common.next') }}</Button>
            </div>

            <div v-if="previewEntityBooks.length > 0" class="space-y-2 border-t border-border pt-3">
              <p class="text-xs text-muted-foreground">
                {{ t('collection.preview.discoveredPartialResults') }}
              </p>
              <div class="flex gap-2">
                <Button type="button" size="sm" variant="outline" @click="handleSelectAllVisible">
                  {{ t('collection.preview.selectAllVisible') }}
                </Button>
                <Button type="button" size="sm" variant="outline" @click="handleSelectAllDiscovered">
                  {{ t('collection.preview.selectAllDiscovered', { count: previewEntityTotal }) }}
                </Button>
                <Button type="button" size="sm" variant="outline" @click="handleDeselectAll">
                  {{ t('collection.preview.deselectAll') }}
                </Button>
              </div>
              <div v-for="group in previewBookGroups" :key="group.name" class="space-y-2">
                <p class="text-xs font-medium text-muted-foreground">{{ group.name }}</p>
                <label v-for="book in group.books" :key="discoveredBookKey(book)" class="flex gap-3 rounded-md border border-border p-3">
                  <input
                    type="checkbox"
                    :checked="
                      previewSelectAllDiscovered
                        ? !previewExcludedKeys.has(discoveredBookKey(book))
                        : previewSelectedKeys.has(discoveredBookKey(book))
                    "
                    @change="toggleDiscoveredBook(book)"
                  />
                  <div class="min-w-0 flex-1">
                    <p class="text-sm font-medium">{{ book.title ?? t('collection.preview.unknownTitle') }}</p>
                    <p v-if="book.authors?.length" class="text-xs text-muted-foreground">{{ book.authors.join(', ') }}</p>
                    <p v-if="book.seriesName && book.seriesIndex != null" class="text-xs text-muted-foreground">
                      {{ t('collection.preview.seriesPosition', { position: book.seriesIndex }) }}
                    </p>
                    <p v-if="book.publishedYear" class="text-xs text-muted-foreground">{{ book.publishedYear }}</p>
                    <p v-if="book.isbn13" class="text-xs text-muted-foreground">{{ book.isbn13 }}</p>
                    <p class="text-xs">{{ book.files?.length ? t('collection.preview.existingWithFiles') : t('collection.preview.notInLibrary') }}</p>
                  </div>
                </label>
              </div>
              <p class="text-xs font-medium">
                {{ t('collection.preview.selectedCount', { count: discoveredSelectionCount() }) }}
              </p>
              <div v-if="previewEntityTotal > DISCOVERY_BOOKS_PAGE_SIZE" class="flex justify-end gap-2">
                <Button :disabled="previewEntityPage === 0 || previewLoading" variant="outline" @click="handlePreviousDiscoveredPage">
                  {{ t('common.previous') }}
                </Button>
                <Button
                  :disabled="(previewEntityPage + 1) * DISCOVERY_BOOKS_PAGE_SIZE >= previewEntityTotal || previewLoading"
                  variant="outline"
                  @click="handleNextDiscoveredPage"
                >
                  {{ t('common.next') }}
                </Button>
              </div>
              <Button
                type="button"
                class="w-full"
                :disabled="
                  previewCollectionId == null || discoveredSelectionCount() === 0 || previewAdding || !isSelectedPreviewCollectionCompatible()
                "
                @click="handleAddDiscoveredEntityBooks"
              >
                {{
                  previewAdding
                    ? t('collection.preview.progress', { processed: previewProgress?.processed ?? 0, total: previewProgress?.total ?? 0 })
                    : t('collection.preview.addSelected', { count: discoveredSelectionCount() })
                }}
              </Button>
            </div>

            <div v-if="previewProgress && previewResult" class="rounded-md border border-border p-3 text-xs space-y-1">
              <p>
                {{ t('collection.preview.progress', { processed: previewProgress.processed, total: previewProgress.total }) }}
              </p>
              <p>{{ t('collection.preview.resultCreated', { count: previewResult.added }) }}</p>
              <p>{{ t('collection.preview.resultReused', { count: previewResult.reused }) }}</p>
              <p>{{ t('collection.preview.resultAlready', { count: previewResult.alreadyInCollection }) }}</p>
              <p>{{ t('collection.preview.resultFailed', { count: previewFailedBookIds.length }) }}</p>
              <p>{{ t('collection.preview.resultReview', { count: previewResult.ambiguous }) }}</p>
              <Button
                v-if="previewFailedBookIds.length > 0"
                type="button"
                size="sm"
                variant="outline"
                :disabled="previewAdding"
                @click="handleRetryFailedDiscoveredBooks"
              >
                {{ t('collection.preview.retryFailed', { count: previewFailedBookIds.length }) }}
              </Button>
            </div>
          </div>

          <p v-if="previewError" class="text-xs text-destructive">{{ previewError }}</p>
          <Button type="button" disabled class="w-full" variant="outline">
            {{ t('collection.preview.addEntireDisabled') }}
          </Button>
        </div>

        <!-- Create new collection -->
        <div class="space-y-2 animate-fade-up" style="animation-delay: 50ms">
          <p class="text-xs font-medium text-foreground uppercase tracking-wider">{{ t('collection.addToSheet.newCollection') }}</p>
          <select
            v-model="selectedLibraryId"
            class="h-9 w-full rounded-md border border-input bg-background text-foreground text-sm px-3 focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <option :value="null" disabled>{{ t('collection.dialog.selectLibrary') }}</option>
            <option v-for="library in libraries" :key="library.id" :value="library.id">{{ library.name }}</option>
          </select>
          <p v-if="isPersonalLibrary(selectedLibraryId)" class="text-xs text-muted-foreground">
            {{ t('collection.personal.hint', { collections: PERSONAL_COLLECTIONS_PER_LIBRARY, books: PERSONAL_COLLECTION_MAX_BOOKS }) }}
          </p>
          <div class="flex items-center gap-2">
            <Input
              v-model="newName"
              data-testid="new-collection-name"
              :placeholder="t('collection.addToSheet.namePlaceholder')"
              class="flex-1 min-w-0"
              @keydown.enter="handleCreate"
            />
            <IconPicker v-model="newIcon" hide-text class="shrink-0" />
            <Button :disabled="!newName.trim() || !newIcon.trim() || selectedLibraryId == null || creating" class="shrink-0" @click="handleCreate">
              <LoaderCircle v-if="creating" :size="14" class="animate-spin motion-reduce:animate-none mr-1" />
              <Plus v-else :size="14" class="mr-1" />
              {{ t('collection.addToSheet.create') }}
            </Button>
          </div>
        </div>

        <!-- Existing collections -->
        <div v-if="localCollections.length > 0" class="pt-4 border-t border-border space-y-2 animate-fade-up" style="animation-delay: 100ms">
          <p class="text-xs font-medium text-foreground uppercase tracking-wider">{{ t('collection.addToSheet.collections') }}</p>
          <CollectionMembershipList
            :collections="localCollections"
            :mutating-id="mutatingCollectionId"
            :is-member="isFullyAdded"
            :highlight="justAdded"
            :label="membershipLabel"
            :disabled="selectionCount() === 0"
            @select="handleCollectionAction"
          />
        </div>

        <div v-else class="text-center py-4 border-t border-border">
          <p class="text-xs text-muted-foreground">{{ t('collection.addToSheet.empty') }}</p>
        </div>

        <!-- Done -->
        <div class="pt-2 border-t border-border">
          <Button variant="outline" class="w-full" @click="handleDone">{{ t('collection.addToSheet.done') }}</Button>
        </div>
      </div>
    </SheetContent>
  </Sheet>
</template>
