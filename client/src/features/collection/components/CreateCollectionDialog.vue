<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { X } from '@lucide/vue'
import { useCollections } from '../composables/useCollections'
import { useCollectionPermissions } from '../composables/useCollectionPermissions'
import { collectionErrorMessage } from '../lib/collection-errors'
import { Button } from '@/components/ui/button'
import IconPicker from '@/components/IconPicker.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { useLibraries } from '@/features/library/composables/useLibraries'
import { useLibraryQueryParam } from '@/composables/useLibraryQueryParam'
import { PERSONAL_COLLECTIONS_PER_LIBRARY, PERSONAL_COLLECTION_MAX_BOOKS, type Collection, type CollectionType } from '@bookorbit/types'
import CollectionSourceField from './CollectionSourceField.vue'
import SourceBookPicker from './SourceBookPicker.vue'
import { useAddSourceBooks, type ChosenBook } from '../composables/useAddSourceBooks'
import { sourcePayload, type BookSource } from '../lib/source-books'

/** A custom collection only has details. An author or series collection starts with its books. */
type Step = 'source' | 'books' | 'details' | 'adding'

const props = defineProps<{ open: boolean; initialLibraryId?: number | null }>()
const emit = defineEmits<{ close: [] }>()

const router = useRouter()
const { createCollection, refreshCollections } = useCollections()
const { libraries, fetchLibraries } = useLibraries()
const selectedLibraryId = useLibraryQueryParam()
const { t } = useI18n()
const { isPersonalLibrary } = useCollectionPermissions()

const name = ref('')
const description = ref('')
const icon = ref('')
const isPublic = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const trimmedName = computed(() => name.value.trim())
const trimmedIcon = computed(() => icon.value.trim())
const collectionType = ref<CollectionType>('custom')
const step = ref<Step>('source')
const sourceQuery = ref('')
const sourceField = ref<InstanceType<typeof CollectionSourceField> | null>(null)
const source = ref<BookSource | null>(null)
const pickerRun = ref(0)
const resolvingSource = ref(false)
const chosenBooks = ref<ChosenBook[]>([])
const createdCollection = ref<Collection | null>(null)
const { total: addTotal, done: addDone, failed: addFailed, addAll } = useAddSourceBooks()
const isPersonal = computed(() => isPersonalLibrary(selectedLibraryId.value))
const isCustom = computed(() => collectionType.value === 'custom')
const showsSource = computed(() => step.value === 'source')
const showsDetails = computed(() => step.value === 'details' || (step.value === 'source' && isCustom.value))
const canShowBooks = computed(() => selectedLibraryId.value !== null && sourceQuery.value.trim() !== '' && !resolvingSource.value)
const canCreate = computed(() => trimmedName.value !== '' && trimmedIcon.value !== '' && selectedLibraryId.value !== null && !saving.value)
const title = computed(() =>
  step.value === 'books' && source.value ? t('collection.sourceBooks.title', { name: source.value.name }) : t('collection.createDialog.title'),
)
const failedTitles = computed(() => addFailed.value.map(({ book }) => book.title).join(', '))
const dialogElement = ref<HTMLElement | null>(null)
let previouslyFocusedElement: HTMLElement | null = null

onMounted(() => {
  void fetchLibraries()
})

watch(
  () => props.open,
  async (open) => {
    if (open && props.initialLibraryId != null) selectedLibraryId.value = props.initialLibraryId
    if (open) resetSource()
    if (open) {
      previouslyFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null
      await nextTick()
      const firstInput = dialogElement.value?.querySelector<HTMLElement>('#create-collection-name')
      const firstFocusable = dialogElement.value?.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled]), select:not([disabled])')
      const initialFocus = firstInput ?? firstFocusable
      initialFocus?.focus()
    } else {
      previouslyFocusedElement?.focus()
      previouslyFocusedElement = null
    }
  },
  { immediate: true },
)

watch(isPersonal, (personal) => {
  if (!personal) return
  collectionType.value = 'custom'
  isPublic.value = false
})

onBeforeUnmount(() => {
  previouslyFocusedElement?.focus()
})

function resetSource() {
  step.value = 'source'
  source.value = null
  chosenBooks.value = []
  createdCollection.value = null
  error.value = null
}

function resetForm() {
  name.value = ''
  description.value = ''
  icon.value = ''
  isPublic.value = false
  collectionType.value = 'custom'
  sourceQuery.value = ''
  resetSource()
}

async function focusDialog() {
  await nextTick()
  dialogElement.value?.focus()
}

function showBooksOf(nextSource: BookSource) {
  source.value = nextSource
  chosenBooks.value = []
  pickerRun.value += 1
  step.value = 'books'
  void focusDialog()
}

async function showBooks() {
  if (!canShowBooks.value || !sourceField.value) return
  resolvingSource.value = true
  error.value = null
  try {
    const nextSource = await sourceField.value.resolve()
    if (nextSource && props.open) showBooksOf(nextSource)
  } catch {
    error.value = t('collection.dialog.sourceSearchFailed')
  } finally {
    resolvingSource.value = false
  }
}

async function handleRename(nextName: string) {
  sourceQuery.value = nextName
  step.value = 'source'
  await nextTick()
  await showBooks()
}

function handleBackToSource() {
  source.value = null
  step.value = 'source'
  void focusDialog()
}

function handleBackToBooks() {
  step.value = 'books'
  void focusDialog()
}

function handleChosen(books: ChosenBook[], chosenSource: BookSource) {
  const previousName = source.value?.name
  chosenBooks.value = books
  source.value = chosenSource
  if (!trimmedName.value || trimmedName.value === previousName) name.value = chosenSource.name
  if (!trimmedIcon.value) icon.value = chosenSource.type === 'author' ? 'UserRound' : 'LibraryBig'
  step.value = 'details'
  void focusDialog()
}

function openCollection() {
  const collection = createdCollection.value
  if (!collection) return
  resetForm()
  emit('close')
  router.push({ name: 'collection', params: { id: collection.id } })
}

async function addBooks(books: ChosenBook[]) {
  if (!createdCollection.value) return
  step.value = 'adding'
  saving.value = true
  try {
    await addAll(createdCollection.value, books)
  } finally {
    saving.value = false
  }
  void refreshCollections()
  if (addFailed.value.length === 0) openCollection()
}

function handleRetryFailed() {
  void addBooks([...addFailed.value])
}

function handleClose() {
  if (saving.value) return
  if (createdCollection.value) resetForm()
  emit('close')
}

function handleDialogKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    handleClose()
    return
  }
  if (event.key !== 'Tab') return

  const focusable = dialogElement.value?.querySelectorAll<HTMLElement>(
    'input:not([disabled]), button:not([disabled]), select:not([disabled]), textarea:not([disabled])',
  )
  const first = focusable?.item(0)
  const last = focusable?.item((focusable?.length ?? 0) - 1)
  if (!first || !last) {
    event.preventDefault()
    dialogElement.value?.focus()
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

async function submit() {
  if (!showsDetails.value) {
    await showBooks()
    return
  }
  if (!trimmedName.value) {
    error.value = t('collection.dialog.nameRequired')
    return
  }
  if (!trimmedIcon.value) {
    error.value = t('collection.dialog.iconRequired')
    return
  }
  saving.value = true
  error.value = null
  try {
    if (selectedLibraryId.value == null) {
      error.value = t('collection.dialog.libraryRequired')
      return
    }
    const linked = isCustom.value || !source.value ? {} : sourcePayload(source.value)
    createdCollection.value = await createCollection(
      trimmedName.value,
      trimmedIcon.value,
      description.value.trim() || undefined,
      isPublic.value || undefined,
      selectedLibraryId.value,
      collectionType.value,
      linked.authorId ?? undefined,
      linked.seriesId ?? undefined,
      ...(linked.sourceName ? [linked.sourceName] : []),
    )
  } catch (e) {
    error.value = collectionErrorMessage(e, t('collection.dialog.createFailed'), t)
    return
  } finally {
    saving.value = false
  }
  if (chosenBooks.value.length > 0) await addBooks(chosenBooks.value)
  else openCollection()
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center">
      <div class="absolute inset-0 bg-scrim" @click="handleClose" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-collection-title"
        aria-describedby="create-collection-description"
        ref="dialogElement"
        tabindex="-1"
        class="relative z-10 mx-4 flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-y-auto rounded-lg border border-border bg-card p-4 shadow-2xl focus:outline-none sm:p-6"
        :class="step === 'books' ? 'h-[calc(100dvh-2rem)] max-w-2xl' : 'max-w-md'"
        @keydown="handleDialogKeydown"
      >
        <div class="flex items-center justify-between mb-5">
          <h2 id="create-collection-title" class="text-base font-semibold text-foreground">{{ title }}</h2>
          <button
            type="button"
            :aria-label="t('common.close')"
            :disabled="saving"
            @click="handleClose"
            class="text-muted-foreground hover:text-foreground transition-colors"
          >
            <X :size="18" aria-hidden="true" />
          </button>
        </div>
        <p id="create-collection-description" class="sr-only">{{ t('collection.createDialog.description') }}</p>

        <SourceBookPicker
          v-if="source && selectedLibraryId !== null"
          v-show="step === 'books'"
          :key="pickerRun"
          :source="source"
          :library-id="selectedLibraryId"
          @back="handleBackToSource"
          @rename="handleRename"
          @chosen="handleChosen"
        />

        <div v-if="step === 'adding'" class="flex flex-col gap-4">
          <div v-if="saving" class="flex flex-col gap-2">
            <p class="text-sm text-foreground" role="status">{{ t('collection.sourceBooks.adding', { done: addDone, total: addTotal }) }}</p>
            <progress class="h-2 w-full accent-primary" :value="addDone" :max="addTotal" :aria-label="t('collection.sourceBooks.progress')" />
          </div>
          <template v-else>
            <p class="text-sm text-destructive" role="alert">
              {{ t('collection.sourceBooks.addFailed', { count: addFailed.length }) }}
            </p>
            <p class="max-h-40 overflow-y-auto break-words text-sm text-muted-foreground">{{ failedTitles }}</p>
            <div class="flex justify-end gap-2">
              <Button type="button" variant="outline" @click="openCollection">{{ t('collection.sourceBooks.openCollection') }}</Button>
              <Button type="button" @click="handleRetryFailed">{{ t('common.retry') }}</Button>
            </div>
          </template>
        </div>

        <form v-if="showsSource || showsDetails" class="flex flex-col gap-4" @submit.prevent="submit">
          <template v-if="showsSource">
            <div class="flex flex-col gap-1.5">
              <label for="create-collection-library" class="text-sm font-medium text-foreground">{{ t('collection.dialog.library') }}</label>
              <select
                id="create-collection-library"
                v-model="selectedLibraryId"
                class="h-9 rounded-md border border-input bg-background text-foreground text-sm px-3 focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option :value="null" disabled>{{ t('collection.dialog.selectLibrary') }}</option>
                <option v-for="library in libraries" :key="library.id" :value="library.id">{{ library.name }}</option>
              </select>
            </div>

            <p v-if="isPersonal" class="text-sm text-muted-foreground">
              {{ t('collection.personal.hint', { collections: PERSONAL_COLLECTIONS_PER_LIBRARY, books: PERSONAL_COLLECTION_MAX_BOOKS }) }}
            </p>
            <div v-else class="flex flex-col gap-1.5">
              <label for="create-collection-type" class="text-sm font-medium text-foreground">{{ t('collection.dialog.type') }}</label>
              <select
                id="create-collection-type"
                v-model="collectionType"
                class="h-9 rounded-md border border-input bg-background text-foreground text-sm px-3"
              >
                <option value="custom">{{ t('collection.dialog.typeCustom') }}</option>
                <option value="author">{{ t('collection.dialog.typeAuthor') }}</option>
                <option value="series">{{ t('collection.dialog.typeSeries') }}</option>
              </select>
            </div>

            <CollectionSourceField
              v-if="collectionType !== 'custom'"
              ref="sourceField"
              v-model="sourceQuery"
              :type="collectionType"
              :library-id="selectedLibraryId"
            />
          </template>

          <template v-if="showsDetails">
            <p v-if="!isCustom" class="text-sm text-muted-foreground">
              {{ t('collection.sourceBooks.chosenCount', { count: chosenBooks.length }) }}
            </p>
            <div class="flex flex-col gap-1.5">
              <label for="create-collection-name" class="text-sm font-medium text-foreground">{{ t('collection.dialog.name') }}</label>
              <input
                id="create-collection-name"
                v-model="name"
                type="text"
                :placeholder="t('collection.createDialog.namePlaceholder')"
                autofocus
                class="h-9 rounded-md border border-input bg-background text-foreground text-sm px-3 focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-muted-foreground"
              />
            </div>

            <div class="flex flex-col gap-1.5">
              <label class="text-sm font-medium text-foreground">{{ t('collection.dialog.icon') }}</label>
              <IconPicker v-model="icon" :placeholder="t('collection.dialog.iconPlaceholder')" />
            </div>

            <div class="flex flex-col gap-1.5">
              <label for="create-collection-description-input" class="text-sm font-medium text-foreground">
                {{ t('collection.dialog.description') }}
              </label>
              <textarea
                id="create-collection-description-input"
                v-model="description"
                rows="2"
                class="rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>

            <div v-if="!isPersonal" class="flex items-center justify-between py-1">
              <div>
                <p class="text-sm font-medium text-foreground">{{ t('collection.visibleToAll') }}</p>
                <p class="mt-0.5 text-xs text-muted-foreground">{{ t('collection.visibleToAllHint') }}</p>
              </div>
              <ToggleSwitch v-model="isPublic" :aria-label="t('collection.visibleToAll')" />
            </div>
          </template>

          <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>

          <div class="flex justify-end gap-2 mt-1">
            <Button v-if="step === 'details'" type="button" variant="outline" :disabled="saving" @click="handleBackToBooks">{{
              t('common.back')
            }}</Button>
            <Button v-else type="button" variant="outline" @click="handleClose">{{ t('common.cancel') }}</Button>
            <Button v-if="showsDetails" type="submit" :disabled="!canCreate">
              {{ saving ? t('collection.dialog.creating') : t('collection.addToSheet.create') }}
            </Button>
            <Button v-else type="submit" :disabled="!canShowBooks">{{ t('collection.sourceBooks.showBooks') }}</Button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>
