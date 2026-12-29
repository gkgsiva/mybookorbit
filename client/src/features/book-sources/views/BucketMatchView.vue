<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useLibraries } from '@/features/library/composables/useLibraries'
import { refDebounced } from '@vueuse/core'
import { Loader2, Wand2 } from '@lucide/vue'

import AutoMatchCard from '../components/AutoMatchCard.vue'
import BookWithoutFileRow from '../components/BookWithoutFileRow.vue'
import { useBookSources } from '../composables/useBookSources'
import { useBucketMatching } from '../composables/useBucketMatching'

const PAGE_BUTTON = 'min-h-11 rounded-md border border-input px-4 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-40'

const { t } = useI18n()
const route = useRoute()
const { libraries } = useLibraries()
const { sources, ensureSources } = useBookSources()

const libraryId = computed(() => Number(route.params.id))
const libraryName = computed(() => libraries.value.find((library) => library.id === libraryId.value)?.name ?? '')
const typed = ref('')
const settled = refDebounced(typed, 300)
const { query, page, pageCount, result, loading, loadFailed, status, starting, startError, nothingClear, load, matchAll } = useBucketMatching(
  () => libraryId.value,
)

const running = computed(() => status.value?.running === true)
const showRun = computed(() => status.value !== null && status.value.total > 0)
const progress = computed(() => (status.value?.total ? Math.round((status.value.processed / status.value.total) * 100) : 0))

function previousPage() {
  page.value -= 1
}

function nextPage() {
  page.value += 1
}

function retry() {
  void load()
}

watch(settled, (value) => {
  query.value = value
})
onMounted(ensureSources)
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto w-full max-w-4xl space-y-4 px-4 py-6">
      <header class="space-y-1">
        <RouterLink :to="{ name: 'library', params: { id: libraryId } }" class="text-sm text-primary hover:underline">
          {{ libraryName ? t('bookSources.match.backTo', { library: libraryName }) : t('bookSources.match.back') }}
        </RouterLink>
        <h1 class="text-xl font-semibold text-foreground">{{ t('bookSources.match.title') }}</h1>
        <p class="text-sm text-muted-foreground">{{ t('bookSources.match.description') }}</p>
      </header>

      <section class="space-y-3 rounded-lg border border-border bg-card p-4">
        <div class="flex flex-wrap items-center gap-3">
          <button
            type="button"
            class="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            :disabled="starting || running || !sources?.bucketEnabled"
            data-test="match-all"
            @click="matchAll"
          >
            <Loader2 v-if="starting || running" class="size-4 motion-safe:animate-spin" aria-hidden="true" />
            <Wand2 v-else class="size-4" aria-hidden="true" />
            {{ t('bookSources.match.matchAll') }}
          </button>
          <p class="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{{ t('bookSources.match.matchAllHint') }}</p>
        </div>
        <p v-if="startError" class="text-sm text-destructive" role="alert">{{ startError }}</p>
        <p v-else-if="nothingClear" class="text-sm text-muted-foreground" role="status">{{ t('bookSources.match.nothingClear') }}</p>
        <div v-if="showRun && status" class="space-y-1.5" role="status" data-test="match-status">
          <p class="text-sm text-foreground">
            {{
              status.checking
                ? t('bookSources.match.checking', { done: status.processed, total: status.total })
                : running
                  ? t('bookSources.match.running', { done: status.processed, total: status.total })
                  : t('bookSources.match.finished', { count: status.processed - status.failed })
            }}
            <span v-if="status.failed > 0" class="text-destructive">{{ t('bookSources.match.failed', { count: status.failed }) }}</span>
          </p>
          <div
            v-if="running"
            class="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            :aria-label="t('bookSources.match.title')"
            :aria-valuenow="progress"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div class="h-full bg-primary" :style="{ width: `${progress}%` }" />
          </div>
        </div>
      </section>

      <AutoMatchCard v-if="sources?.bucketEnabled" :key="libraryId" :library-id="libraryId" />

      <div class="flex flex-wrap items-center gap-3">
        <input
          v-model="typed"
          type="search"
          class="h-11 min-w-0 flex-1 basis-60 rounded-md border border-input bg-background px-3 text-sm text-foreground"
          :aria-label="t('bookSources.match.filter')"
          :placeholder="t('bookSources.match.filter')"
        />
        <p v-if="result" class="text-sm text-muted-foreground" role="status">{{ t('bookSources.match.count', { count: result.total }) }}</p>
      </div>

      <div v-if="loadFailed" class="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
        {{ t('bookSources.match.loadFailed') }}
        <button type="button" class="min-h-9 rounded-md border border-input px-3 text-foreground" @click="retry">{{ t('common.retry') }}</button>
      </div>
      <p v-else-if="!result" class="text-sm text-muted-foreground" role="status">{{ t('bookSources.match.loading') }}</p>
      <p
        v-else-if="result.items.length === 0"
        class="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground"
      >
        {{ query ? t('bookSources.match.noFilterResults') : t('bookSources.match.empty') }}
      </p>
      <ul v-else class="divide-y divide-border rounded-lg border border-border bg-card" :aria-busy="loading">
        <BookWithoutFileRow v-for="book in result.items" :key="book.bookId" :book="book" @added="retry" />
      </ul>

      <nav v-if="pageCount > 1" class="flex items-center justify-center gap-3" :aria-label="t('bookSources.match.pages')">
        <button type="button" :class="PAGE_BUTTON" :disabled="page <= 1 || loading" @click="previousPage">
          {{ t('bookSources.match.previous') }}
        </button>
        <span class="text-sm text-muted-foreground">{{ t('bookSources.match.page', { page, pages: pageCount }) }}</span>
        <button type="button" :class="PAGE_BUTTON" :disabled="page >= pageCount || loading" @click="nextPage">
          {{ t('bookSources.match.next') }}
        </button>
      </nav>
    </div>
  </div>
</template>
