<script setup lang="ts">
import { SECRET_INPUT_ATTRS } from '@/lib/secret-input'
import { computed, reactive, ref } from 'vue'
import { BookMarked, Loader2, TriangleAlert, X } from '@lucide/vue'
import { DEFAULT_HARDCOVER_LIBRARY_INCLUDE, type HardcoverLibraryInclude, type HardcoverLibrarySummary } from '@bookorbit/types'
import { createHardcoverLibrary } from '../api/hardcover-library.api'
import HardcoverBucketFolderPicker from './HardcoverBucketFolderPicker.vue'

const emit = defineEmits<{
  close: []
  created: [summary: HardcoverLibrarySummary]
}>()

const INCLUDE_OPTIONS: { key: keyof HardcoverLibraryInclude; label: string; hint: string }[] = [
  { key: 'lists', label: 'Lists', hint: 'Every list on your account, each as a collection' },
  { key: 'wantToRead', label: 'Want to read', hint: 'Your Want to read shelf' },
  { key: 'followedSeries', label: 'Followed series', hint: 'Series you follow, with the books you do not have yet' },
  { key: 'readSeries', label: 'Series you read', hint: 'Series of the books you are reading or have read' },
  { key: 'allShelves', label: 'All other shelves', hint: 'Every book you marked Read, Currently reading, Paused or Did not finish' },
]

const form = reactive({ name: 'Hardcover', apiToken: '', bucketPrefix: '' })
const include = reactive<HardcoverLibraryInclude>({ ...DEFAULT_HARDCOVER_LIBRARY_INCLUDE })
const saving = ref(false)
const error = ref<string | null>(null)

const canSave = computed(() => form.name.trim() !== '' && form.apiToken.trim() !== '' && Object.values(include).some(Boolean) && !saving.value)

function handleClose(): void {
  if (!saving.value) emit('close')
}

async function handleSubmit(): Promise<void> {
  if (!canSave.value) return
  saving.value = true
  error.value = null
  try {
    const summary = await createHardcoverLibrary({
      name: form.name.trim(),
      apiToken: form.apiToken.trim(),
      bucketPrefix: form.bucketPrefix,
      include: { ...include },
    })
    emit('created', summary)
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-80 flex items-end justify-center bg-scrim sm:items-center sm:p-4" role="presentation" @click.self="handleClose">
      <form
        class="flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-background shadow-2xl sm:max-w-xl sm:rounded-2xl sm:border sm:border-border"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hardcover-create-title"
        @submit.prevent="handleSubmit"
      >
        <header class="flex items-center gap-3 border-b border-border px-5 py-3">
          <span class="flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary" aria-hidden="true">
            <BookMarked :size="18" />
          </span>
          <div class="min-w-0 flex-1">
            <h2 id="hardcover-create-title" class="text-base font-semibold text-foreground">Create from Hardcover</h2>
            <p class="text-xs text-muted-foreground">Your Hardcover books become a library. Match them to bucket files later.</p>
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

        <div class="space-y-5 overflow-y-auto px-5 py-4">
          <label class="block space-y-1.5">
            <span class="text-sm font-medium text-foreground">Library name</span>
            <input
              v-model="form.name"
              type="text"
              maxlength="255"
              required
              class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
          </label>

          <label class="block space-y-1.5">
            <span class="text-sm font-medium text-foreground">Hardcover API key</span>
            <input
              v-model="form.apiToken"
              v-bind="SECRET_INPUT_ATTRS"
              type="text"
              required
              class="input-secret h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              placeholder="From hardcover.app, Settings, API access"
            />
            <span class="block text-xs text-muted-foreground"
              >Used only to read your lists, shelves and series. Nothing is written to Hardcover.</span
            >
          </label>

          <fieldset class="space-y-2">
            <legend class="text-sm font-medium text-foreground">Books to bring in</legend>
            <label v-for="option in INCLUDE_OPTIONS" :key="option.key" class="flex items-start gap-2.5 rounded-md px-1 py-1">
              <input v-model="include[option.key]" type="checkbox" class="mt-0.5 size-4 accent-primary" />
              <span class="min-w-0">
                <span class="block text-sm text-foreground">{{ option.label }}</span>
                <span class="block text-xs text-muted-foreground">{{ option.hint }}</span>
              </span>
            </label>
          </fieldset>

          <div class="space-y-1.5">
            <span class="text-sm font-medium text-foreground">Bucket folder to match files from</span>
            <HardcoverBucketFolderPicker v-model="form.bucketPrefix" />
            <span class="block text-xs text-muted-foreground">You can change it later on the library's Hardcover page.</span>
          </div>
        </div>

        <footer class="border-t border-border px-5 py-3">
          <p v-if="error" class="mb-2 flex items-start gap-2 text-xs text-destructive" role="alert">
            <TriangleAlert :size="14" class="mt-px shrink-0" aria-hidden="true" />
            <span>{{ error }}</span>
          </p>
          <div class="flex items-center justify-end gap-2">
            <button
              type="button"
              class="h-9 rounded-md border border-border px-3.5 text-sm font-medium hover:bg-muted"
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
              <Loader2 v-if="saving" class="size-4 motion-safe:animate-spin" aria-hidden="true" />
              Create library
            </button>
          </div>
        </footer>
      </form>
    </div>
  </Teleport>
</template>
