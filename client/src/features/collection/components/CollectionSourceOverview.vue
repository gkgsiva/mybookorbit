<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookOpen, UserRound } from '@lucide/vue'
import type { AuthorDetail, Collection, SeriesBooksPage } from '@bookorbit/types'
import { fetchAuthor } from '@/features/author/api/author'
import AuthorPortrait from '@/features/author/components/AuthorPortrait.vue'
import { fetchSeriesBooks } from '@/features/series/api/series'

const props = defineProps<{ collection: Collection }>()
const { t } = useI18n()
const author = ref<AuthorDetail | null>(null)
const series = ref<SeriesBooksPage['seriesInfo'] | null>(null)
const loading = ref(false)
const failed = ref(false)
let requestId = 0

const unavailableCount = computed(() => {
  const withFiles = props.collection.booksWithFiles ?? 0
  return Math.max(0, props.collection.bookCount - withFiles)
})
const sourceAuthors = computed(() => series.value?.authors ?? [])
async function loadSource() {
  const id = ++requestId
  loading.value = true
  failed.value = false
  author.value = null
  series.value = null
  try {
    if (props.collection.type === 'author' && props.collection.authorId !== null) {
      author.value = await fetchAuthor(props.collection.authorId)
    } else if (props.collection.type === 'series' && props.collection.seriesId !== null && props.collection.libraryId !== null) {
      const result = await fetchSeriesBooks(props.collection.seriesId, {
        page: 0,
        size: 1,
        sort: 'seriesIndex',
        order: 'asc',
        libraryId: props.collection.libraryId,
      })
      series.value = result.seriesInfo
    }
  } catch {
    if (id === requestId) failed.value = true
  } finally {
    if (id === requestId) loading.value = false
  }
}

function retrySourceLoad() {
  void loadSource()
}

watch(
  () => [props.collection.id, props.collection.type, props.collection.authorId, props.collection.seriesId, props.collection.libraryId],
  () => void loadSource(),
  { immediate: true },
)
</script>

<template>
  <section class="mx-4 mb-4 rounded-lg border border-border bg-card p-4 md:mx-6" :aria-label="t('collection.sourceOverview.title')">
    <div class="flex flex-col gap-4 sm:flex-row sm:items-start">
      <div v-if="author" class="h-20 w-20 shrink-0 overflow-hidden rounded-full">
        <AuthorPortrait :author="author" shape="circle" :show-source-badge="false" />
      </div>
      <div v-else class="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden="true">
        <UserRound v-if="collection.type === 'author'" :size="30" />
        <BookOpen v-else :size="30" />
      </div>
      <div class="min-w-0 flex-1">
        <h2 class="text-base font-semibold text-foreground">{{ collection.name }}</h2>
        <p v-if="collection.type === 'author' && author?.sortName && author.sortName !== author.name" class="mt-1 text-sm text-muted-foreground">
          {{ author.sortName }}
        </p>
        <p v-if="collection.type === 'author' && author?.description" class="mt-2 line-clamp-3 text-sm text-muted-foreground">
          {{ author.description }}
        </p>
        <p v-if="collection.type === 'series' && sourceAuthors.length" class="mt-2 text-sm text-muted-foreground">
          {{ sourceAuthors.join(', ') }}
        </p>
        <p v-if="loading" class="mt-2 text-sm text-muted-foreground" role="status">{{ t('common.loading') }}</p>
        <div v-else-if="failed" class="mt-2 flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
          <span>{{ t('collection.sourceOverview.loadFailed') }}</span>
          <button type="button" class="min-h-9 rounded-md border border-input px-3 text-foreground" @click="retrySourceLoad">
            {{ t('common.retry') }}
          </button>
        </div>
        <p v-else-if="collection.type === 'series'" class="mt-2 text-xs text-muted-foreground">
          {{ t('collection.sourceOverview.seriesNote') }}
        </p>
      </div>
    </div>

    <dl class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div class="rounded-md bg-muted/40 px-3 py-2">
        <dt class="text-xs text-muted-foreground">{{ t('collection.sourceOverview.knownBooks') }}</dt>
        <dd class="mt-1 text-sm font-semibold tabular-nums text-foreground">{{ collection.bookCount }}</dd>
      </div>
      <div class="rounded-md bg-muted/40 px-3 py-2">
        <dt class="text-xs text-muted-foreground">{{ t('collection.sourceOverview.withFiles') }}</dt>
        <dd class="mt-1 text-sm font-semibold tabular-nums text-foreground">{{ collection.booksWithFiles ?? 0 }}</dd>
      </div>
      <div class="rounded-md bg-muted/40 px-3 py-2">
        <dt class="text-xs text-muted-foreground">{{ t('collection.sourceOverview.withoutFiles') }}</dt>
        <dd class="mt-1 text-sm font-semibold tabular-nums text-foreground">{{ unavailableCount }}</dd>
      </div>
      <div class="rounded-md bg-muted/40 px-3 py-2">
        <dt class="text-xs text-muted-foreground">{{ t('collection.sourceOverview.pending') }}</dt>
        <dd class="mt-1 text-sm font-semibold tabular-nums text-foreground">{{ collection.pendingDiscoveryCount ?? 0 }}</dd>
      </div>
    </dl>
  </section>
</template>
