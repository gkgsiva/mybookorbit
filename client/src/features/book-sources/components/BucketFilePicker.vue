<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { watchDebounced } from '@vueuse/core'
import type { BookFileStoreName, BucketFile, BucketFileSuggestion } from '@bookorbit/types'

import { fetchSuggestions, searchBucket } from '../api/book-sources.api'
import BucketBrowser from './BucketBrowser.vue'
import BucketFileRow from './BucketFileRow.vue'

const MIN_QUERY = 2

/** `known` holds suggestions the page already has, so they are not fetched again. */
const props = defineProps<{ bookId: number; store: BookFileStoreName; known?: BucketFileSuggestion[]; disabled?: boolean }>()
const emit = defineEmits<{ pick: [key: string] }>()
const { t } = useI18n()

const suggestions = ref<BucketFileSuggestion[] | null>(props.known ?? null)
const query = ref('')
const results = ref<BucketFile[] | null>(null)
const failed = ref(false)
const browsing = ref(false)

async function loadSuggestions() {
  try {
    suggestions.value = await fetchSuggestions(props.bookId, props.store)
  } catch {
    failed.value = true
  }
}

async function runSearch() {
  const wanted = query.value.trim()
  results.value = null
  failed.value = false
  if (wanted.length < MIN_QUERY) return
  try {
    const found = await searchBucket(wanted, props.store)
    if (wanted === query.value.trim()) results.value = found
  } catch {
    if (wanted === query.value.trim()) failed.value = true
  }
}

function toggleBrowsing() {
  browsing.value = !browsing.value
}

function handlePick(key: string) {
  emit('pick', key)
}

watchDebounced(query, runSearch, { debounce: 300 })
onMounted(() => {
  if (!suggestions.value) void loadSuggestions()
})
</script>

<template>
  <div class="space-y-3 rounded-lg border border-border p-3" data-test="bucket-file-picker">
    <input
      v-model="query"
      type="search"
      class="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
      :aria-label="t(`bookSources.${store}.search`)"
      :placeholder="t(`bookSources.${store}.search`)"
    />
    <p v-if="failed" class="text-xs text-destructive" role="alert">{{ t(`bookSources.${store}.loadFailed`) }}</p>
    <template v-else-if="query.trim().length >= MIN_QUERY">
      <p v-if="!results" class="text-xs text-muted-foreground" role="status">{{ t('common.loading') }}</p>
      <p v-else-if="results.length === 0" class="text-xs text-muted-foreground">{{ t('bookSources.bucket.noResults') }}</p>
      <ul v-else class="max-h-80 space-y-1 overflow-y-auto">
        <BucketFileRow v-for="file in results" :key="file.key" :file="file" show-folder :disabled="disabled" @pick="handlePick" />
      </ul>
    </template>
    <template v-else>
      <p v-if="!suggestions" class="text-xs text-muted-foreground" role="status">{{ t('bookSources.bucket.looking') }}</p>
      <p v-else-if="suggestions.length === 0" class="text-xs text-muted-foreground">{{ t(`bookSources.${store}.noSuggestions`) }}</p>
      <ul v-else class="space-y-1">
        <BucketFileRow
          v-for="file in suggestions"
          :key="file.key"
          :file="file"
          :score="file.score"
          show-folder
          :disabled="disabled"
          @pick="handlePick"
        />
      </ul>
    </template>
    <button
      type="button"
      class="min-h-9 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :aria-expanded="browsing"
      @click="toggleBrowsing"
    >
      {{ browsing ? t('bookSources.bucket.hideBrowser') : t('bookSources.bucket.browse') }}
    </button>
    <BucketBrowser v-if="browsing" :store="store" :disabled="disabled" @pick="handlePick" />
  </div>
</template>
