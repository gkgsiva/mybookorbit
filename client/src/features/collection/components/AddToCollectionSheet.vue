<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Library, LoaderCircle, Plus } from '@lucide/vue'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import CollectionMembershipList from './CollectionMembershipList.vue'
import { useCollections } from '../composables/useCollections'
import IconPicker from '@/components/IconPicker.vue'
import type { BookSelectionPayload, Collection } from '@bookorbit/types'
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
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  done: []
}>()

const { fetchCollectionsWithMembership, createCollection, addBooksToCollection, removeBooksFromCollection } = useCollections()
const { libraries, fetchLibraries } = useLibraries()
const { keyboardHeight } = useVirtualKeyboard()
const { t } = useI18n()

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
const metadataSearch = useMetadataSearch()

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
      selectedLibraryId.value = props.selectionPayload.query?.libraryId ?? null
      void fetchLibraries()
      void metadataSearch.loadProviders()
      try {
        localCollections.value = await fetchCollectionsWithMembership(props.selectionPayload)
        previewCollectionId.value = localCollections.value.find((collection) => collection.libraryId === selectedLibraryId.value)?.id ?? null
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
  previewError.value = null
  previewTotal.value = 0
}

async function searchPreview() {
  const query = previewQuery.value.trim()
  if (!query || selectedLibraryId.value == null) return
  previewLoading.value = true
  previewError.value = null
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

function existingMatch(candidate: MetadataCandidate) {
  const title = candidate.title?.trim().toLowerCase()
  if (!title) return null
  return existingBooks.value.find((book) => book.title?.trim().toLowerCase() === title && book.libraryId === selectedLibraryId.value) ?? null
}

async function handleAddPreviewCandidate(candidate: MetadataCandidate) {
  if (previewCollectionId.value == null || selectedLibraryId.value == null) return
  const providerIdentifiers: Record<string, string> = {}
  if (candidate.providerId) providerIdentifiers[candidate.provider] = candidate.providerId
  const response = await api(`/api/v1/collections/${previewCollectionId.value}/discover-books`, {
    method: 'POST',
    body: JSON.stringify({
      libraryId: selectedLibraryId.value,
      items: [
        {
          libraryId: selectedLibraryId.value,
          title: candidate.title ?? candidate.displayTitle ?? '',
          authors: candidate.authors ?? [],
          series: candidate.seriesName ? { name: candidate.seriesName, position: candidate.seriesIndex } : undefined,
          description: candidate.description,
          publishedYear: candidate.publishedYear,
          publisher: candidate.publisher,
          language: candidate.language,
          isbns: candidate.isbn13 ? [candidate.isbn13] : [],
          providerIdentifiers,
          coverUrl: candidate.coverUrl,
        },
      ],
    }),
  })
  if (!response.ok) {
    toast.error(t('collection.addToSheet.addFailed'))
    return
  }
  toast.success(t('collection.preview.addIndividual'))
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
      await addBooksToCollection(collection.id, props.selectionPayload)
      const total = selectionCount()
      localCollections.value = localCollections.value.map((c) => (c.id === collection.id ? { ...c, memberCount: total } : c))
      markCollectionChanged(collection.id)
      toast.success(t('collection.addToSheet.createdAndAdded', { name: collection.name, count: total }))
    } catch {
      toast.error(t('collection.addToSheet.createdButAddFailed', { name: collection.name }))
    }
  } catch {
    toast.error(t('collection.addToSheet.createFailed'))
  } finally {
    creating.value = false
  }
}

async function handleAddTo(collection: Collection) {
  const total = selectionCount()
  if (isFullyAdded(collection) || total === 0 || mutatingCollectionId.value === collection.id) return
  mutatingCollectionId.value = collection.id
  try {
    await addBooksToCollection(collection.id, props.selectionPayload)
    markCollectionChanged(collection.id)
    localCollections.value = localCollections.value.map((c) => (c.id === collection.id ? { ...c, memberCount: total } : c))
    const alreadyHad = membershipCount(collection)
    const added = total - alreadyHad
    const msg =
      alreadyHad > 0
        ? t('collection.addToSheet.addedNewWithExisting', { count: added, name: collection.name, alreadyHad })
        : t('collection.addToSheet.addedToCollection', { count: total, name: collection.name })
    toast.success(msg)
  } catch {
    toast.error(t('collection.addToSheet.addFailed'))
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
      </SheetHeader>

      <div class="px-4 pb-4 space-y-4">
        <p class="text-xs text-muted-foreground animate-fade-up">
          {{ t('collection.addToSheet.selectedCount', { count: selectionCount() }) }}
        </p>

        <div class="space-y-3 border-b border-border pb-4">
          <div class="flex gap-2">
            <button type="button" class="h-8 px-3 rounded-md text-sm border border-input" @click="setPreviewMode('book')">
              {{ t('collection.preview.book') }}
            </button>
            <button type="button" class="h-8 px-3 rounded-md text-sm border border-input" @click="setPreviewMode('author')">
              {{ t('collection.preview.author') }}
            </button>
            <button type="button" class="h-8 px-3 rounded-md text-sm border border-input" @click="setPreviewMode('series')">
              {{ t('collection.preview.series') }}
            </button>
          </div>
          <div class="flex gap-2">
            <Input v-model="previewQuery" :placeholder="t('collection.preview.searchPlaceholder')" class="flex-1" @keydown.enter="searchPreview" />
            <Button :disabled="!previewQuery.trim() || selectedLibraryId == null || previewLoading" @click="searchPreview">
              {{ previewLoading ? t('collection.preview.loading') : t('collection.preview.search') }}
            </Button>
          </div>
          <select v-model="previewCollectionId" class="h-9 w-full rounded-md border border-input bg-background text-foreground text-sm px-3">
            <option :value="null" disabled>{{ t('collection.dialog.selectCollection') }}</option>
            <option v-for="collection in localCollections" :key="collection.id" :value="collection.id">{{ collection.name }}</option>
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
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  class="mt-2"
                  :disabled="previewCollectionId == null"
                  @click="handleAddPreviewCandidate(candidate)"
                >
                  {{ t('collection.preview.addIndividual') }}
                </Button>
              </div>
            </div>
          </div>

          <div v-else class="space-y-2">
            <div v-for="item in previewItems" :key="item.id" class="rounded-md border border-border p-3">
              <p class="text-sm font-medium">{{ item.name }}</p>
              <p v-if="item.authors?.length" class="text-xs text-muted-foreground">{{ item.authors.join(', ') }}</p>
              <p v-if="item.bookCount != null" class="text-xs text-muted-foreground">
                {{ t('collection.preview.bookCount', { count: item.bookCount }) }}
              </p>
            </div>
            <div v-if="previewTotal > 20" class="flex justify-end gap-2">
              <Button :disabled="previewPage === 0" variant="outline" @click="previousPreviewPage">{{ t('common.previous') }}</Button>
              <Button :disabled="(previewPage + 1) * 20 >= previewTotal" variant="outline" @click="nextPreviewPage">{{ t('common.next') }}</Button>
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
