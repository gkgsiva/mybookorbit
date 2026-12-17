<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { FolderOpen, Loader2, TriangleAlert, X } from '@lucide/vue'
import type { HardcoverFolderFile, HardcoverLibraryJobStatus } from '@bookorbit/types'
import { fetchFolderFiles, fetchMyCollections, startFolderCollection } from '../api/hardcover-library.api'
import { formatSize } from '../lib/format'
import HardcoverBucketFolderPicker from './HardcoverBucketFolderPicker.vue'

const SHOWN_LIMIT = 500

const props = defineProps<{
  libraryId: number
  initialFolder: string
}>()

const emit = defineEmits<{
  close: []
  started: [status: HardcoverLibraryJobStatus]
}>()

const target = ref<'new' | 'existing'>('new')
const name = ref('')
const collectionId = ref<number | null>(null)
const collections = ref<{ id: number; name: string }[]>([])
const folder = ref(props.initialFolder)
const files = ref<HardcoverFolderFile[]>([])
const truncated = ref(false)
const selected = ref<Set<string>>(new Set())
const filter = ref('')
const loadingFiles = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)

const filtered = computed(() => {
  const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length === 0 ? files.value : files.value.filter((file) => words.every((w) => file.key.toLowerCase().includes(w)))
})
const shown = computed(() => filtered.value.slice(0, SHOWN_LIMIT))
const allFilteredSelected = computed(() => filtered.value.length > 0 && filtered.value.every((file) => selected.value.has(file.key)))
const canSave = computed(
  () => selected.value.size > 0 && !saving.value && (target.value === 'new' ? name.value.trim() !== '' : collectionId.value !== null),
)

async function loadFiles(): Promise<void> {
  loadingFiles.value = true
  error.value = null
  try {
    const page = await fetchFolderFiles(props.libraryId, folder.value)
    files.value = page.files
    truncated.value = page.truncated
    selected.value = new Set()
    if (!name.value.trim()) name.value = folder.value.split('/').filter(Boolean).at(-1) ?? ''
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
    files.value = []
  } finally {
    loadingFiles.value = false
  }
}

function toggleFile(key: string): void {
  const next = new Set(selected.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  selected.value = next
}

function toggleAll(): void {
  const next = new Set(selected.value)
  if (allFilteredSelected.value) filtered.value.forEach((file) => next.delete(file.key))
  else filtered.value.forEach((file) => next.add(file.key))
  selected.value = next
}

function handleClose(): void {
  if (!saving.value) emit('close')
}

async function handleSubmit(): Promise<void> {
  if (!canSave.value) return
  saving.value = true
  error.value = null
  try {
    const objectKeys = files.value.filter((file) => selected.value.has(file.key)).map((file) => file.key)
    const status = await startFolderCollection(
      props.libraryId,
      target.value === 'new' ? { name: name.value.trim(), objectKeys } : { collectionId: collectionId.value!, objectKeys },
    )
    emit('started', status)
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    saving.value = false
  }
}

watch(folder, () => void loadFiles())
onMounted(async () => {
  void loadFiles()
  try {
    collections.value = await fetchMyCollections()
  } catch {
    collections.value = []
  }
})
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-80 flex items-end justify-center bg-scrim sm:items-center sm:p-4" role="presentation" @click.self="handleClose">
      <form
        class="flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-background shadow-2xl sm:max-w-2xl sm:rounded-2xl sm:border sm:border-border"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hardcover-folder-collection-title"
        @submit.prevent="handleSubmit"
      >
        <header class="flex items-center gap-3 border-b border-border px-5 py-3">
          <span class="flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary" aria-hidden="true">
            <FolderOpen :size="18" />
          </span>
          <div class="min-w-0 flex-1">
            <h2 id="hardcover-folder-collection-title" class="text-base font-semibold text-foreground">Collection from a bucket folder</h2>
            <p class="text-xs text-muted-foreground">Pick files. Each one joins the collection as a book of this library.</p>
          </div>
          <button
            type="button"
            class="flex size-9 items-center justify-center rounded-lg hover:bg-muted"
            aria-label="Close"
            :disabled="saving"
            @click="handleClose"
          >
            <X :size="18" aria-hidden="true" />
          </button>
        </header>

        <div class="space-y-4 overflow-y-auto px-5 py-4">
          <fieldset class="space-y-2">
            <legend class="mb-1 text-sm font-medium text-foreground">Collection</legend>
            <label class="flex items-center gap-2 text-sm text-foreground">
              <input v-model="target" type="radio" value="new" class="size-4 accent-primary" /> New collection
            </label>
            <input
              v-if="target === 'new'"
              v-model="name"
              type="text"
              maxlength="255"
              class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              placeholder="Collection name"
            />
            <label class="flex items-center gap-2 text-sm text-foreground">
              <input v-model="target" type="radio" value="existing" class="size-4 accent-primary" :disabled="collections.length === 0" /> Add to one
              of my collections
            </label>
            <select
              v-if="target === 'existing'"
              v-model="collectionId"
              class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              aria-label="Your collection"
            >
              <option :value="null" disabled>Choose a collection</option>
              <option v-for="collection in collections" :key="collection.id" :value="collection.id">{{ collection.name }}</option>
            </select>
          </fieldset>

          <div class="space-y-1.5">
            <span class="text-sm font-medium text-foreground">Bucket folder</span>
            <HardcoverBucketFolderPicker v-model="folder" />
          </div>

          <div class="space-y-2">
            <div class="flex flex-wrap items-center gap-2">
              <input
                v-model="filter"
                type="search"
                class="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-sm"
                placeholder="Filter files"
              />
              <button
                type="button"
                class="h-8 rounded-md border border-input px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
                :disabled="filtered.length === 0"
                @click="toggleAll"
              >
                {{ allFilteredSelected ? 'Clear selection' : `Select all ${filtered.length}` }}
              </button>
            </div>
            <p v-if="loadingFiles" class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> Listing files
            </p>
            <p v-else-if="files.length === 0" class="text-sm text-muted-foreground">No book files in this folder.</p>
            <ul v-else class="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">
              <li v-for="file in shown" :key="file.key">
                <label class="flex cursor-pointer items-center gap-2.5 px-2.5 py-1.5 hover:bg-muted/50">
                  <input type="checkbox" class="size-4 shrink-0 accent-primary" :checked="selected.has(file.key)" @change="toggleFile(file.key)" />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-xs text-foreground" :title="file.key">{{ file.name }}</span>
                    <span class="block truncate text-[11px] text-muted-foreground"
                      >{{ file.folder || 'bucket root' }} · {{ formatSize(file.sizeBytes) }}</span
                    >
                  </span>
                  <span v-if="file.linked" class="shrink-0 rounded-full bg-primary/12 px-1.5 py-0.5 text-[11px] text-primary">In BookOrbit</span>
                </label>
              </li>
            </ul>
            <p v-if="filtered.length > shown.length || truncated" class="text-xs text-muted-foreground">
              Showing {{ shown.length }} of {{ filtered.length }}{{ truncated ? ' (the folder has more files than can be listed)' : '' }}. Filter to
              narrow the list.
            </p>
            <p class="text-xs text-muted-foreground">
              A file already in BookOrbit brings its book. A file that clearly is one of your Hardcover books without a file is matched to it. Any
              other file becomes a new book.
            </p>
          </div>

          <p v-if="error" class="flex items-start gap-2 text-sm text-destructive" role="alert">
            <TriangleAlert :size="16" class="mt-0.5 shrink-0" aria-hidden="true" /> {{ error }}
          </p>
        </div>

        <footer class="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <span class="me-auto text-xs text-muted-foreground tabular-nums">{{ selected.size }} selected</span>
          <button
            type="button"
            class="h-9 rounded-md border border-input px-4 text-sm font-medium hover:bg-muted"
            :disabled="saving"
            @click="handleClose"
          >
            Cancel
          </button>
          <button
            type="submit"
            class="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            :disabled="!canSave"
          >
            <Loader2 v-if="saving" class="size-4 motion-safe:animate-spin" aria-hidden="true" /> Add {{ selected.size }} books
          </button>
        </footer>
      </form>
    </div>
  </Teleport>
</template>
