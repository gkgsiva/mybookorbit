<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isSameName } from '@bookorbit/types'
import { api } from '@/lib/api'
import type { BookSource } from '../lib/source-books'

type LibrarySource = { id: number; name: string; bookCount?: number }

const props = defineProps<{ type: BookSource['type']; libraryId: number | null }>()
const query = defineModel<string>({ required: true })

const SUGGESTION_DELAY_MS = 300
const MAX_SUGGESTIONS = 20

const { t } = useI18n()
const suggestions = ref<LibrarySource[]>([])
const suggestionsOpen = ref(false)
const failed = ref(false)
const picked = ref<LibrarySource | null>(null)
let timer: ReturnType<typeof setTimeout> | null = null
let requestSequence = 0

const label = computed(() => (props.type === 'author' ? t('collection.dialog.author') : t('collection.dialog.series')))
const hint = computed(() => (props.type === 'author' ? t('collection.sourceBooks.authorHint') : t('collection.sourceBooks.seriesHint')))

async function findInLibrary(name: string): Promise<LibrarySource[]> {
  if (props.libraryId === null || !name) return []
  const path = props.type === 'author' ? 'authors' : 'series'
  const response = await api(`/api/v1/${path}?libraryId=${props.libraryId}&q=${encodeURIComponent(name)}&size=${MAX_SUGGESTIONS}`)
  if (!response.ok) throw new Error('Source search failed')
  return ((await response.json()) as { items?: LibrarySource[] }).items ?? []
}

function stopSuggesting() {
  if (timer) clearTimeout(timer)
  timer = null
  requestSequence += 1
}

async function suggest() {
  const requestId = ++requestSequence
  failed.value = false
  try {
    const found = await findInLibrary(query.value.trim())
    if (requestId === requestSequence) suggestions.value = found
  } catch {
    if (requestId !== requestSequence) return
    suggestions.value = []
    failed.value = true
  }
}

function handleInput() {
  picked.value = null
  suggestionsOpen.value = true
  stopSuggesting()
  timer = setTimeout(() => void suggest(), SUGGESTION_DELAY_MS)
}

function handlePick(suggestion: LibrarySource) {
  stopSuggesting()
  picked.value = suggestion
  query.value = suggestion.name
  suggestions.value = []
  suggestionsOpen.value = false
}

/** What was picked or typed: the library's author or series when it has one of that name. */
async function resolve(): Promise<BookSource | null> {
  const name = query.value.trim()
  if (!name) return null
  stopSuggesting()
  suggestionsOpen.value = false
  const known = picked.value ?? (await findInLibrary(name)).find((item) => isSameName(item.name, name))
  return { type: props.type, id: known?.id ?? null, name: known?.name ?? name }
}

watch(
  () => [props.type, props.libraryId],
  () => {
    stopSuggesting()
    picked.value = null
    suggestions.value = []
    failed.value = false
  },
)

onBeforeUnmount(stopSuggesting)
defineExpose({ resolve })
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <label for="create-collection-source" class="text-sm font-medium text-foreground">{{ label }}</label>
    <input
      id="create-collection-source"
      v-model="query"
      type="search"
      autocomplete="off"
      maxlength="255"
      aria-describedby="create-collection-source-hint"
      class="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
      @input="handleInput"
    />
    <div v-if="suggestionsOpen && suggestions.length > 0" class="max-h-40 overflow-y-auto rounded-md border border-border">
      <button
        v-for="suggestion in suggestions"
        :key="suggestion.id"
        type="button"
        class="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-foreground hover:bg-muted"
        @click="handlePick(suggestion)"
      >
        <span class="min-w-0 break-words">{{ suggestion.name }}</span>
        <span v-if="suggestion.bookCount !== undefined" class="shrink-0 text-xs text-muted-foreground">
          {{ t('collection.preview.bookCount', { count: suggestion.bookCount }) }}
        </span>
      </button>
    </div>
    <p id="create-collection-source-hint" class="text-xs text-muted-foreground">{{ hint }}</p>
    <p v-if="failed" class="text-xs text-destructive" role="alert">{{ t('collection.dialog.sourceSearchFailed') }}</p>
  </div>
</template>
