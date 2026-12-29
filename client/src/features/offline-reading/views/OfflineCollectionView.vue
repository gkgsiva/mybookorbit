<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Loader2 } from '@lucide/vue'
import OfflinePageShell from '../components/OfflinePageShell.vue'
import OfflineShelfRow from '../components/OfflineShelfRow.vue'
import { useKeptFiles } from '../composables/useKeptFiles'
import { useOfflineShelf } from '../composables/useOfflineShelf'

const props = defineProps<{ collectionId: number }>()

const { t } = useI18n()
const { keptFile } = useKeptFiles()
const { collection, books, shown, hasMore, keptOnly, keptCount, loading, thumbnails, showMore, showKeptOnly } = useOfflineShelf(
  () => props.collectionId,
)

const backRoute = { name: 'offline-books', query: { tab: 'collections' } }
const fullPage = computed(() => ({ name: 'collection', params: { id: props.collectionId } }))
const isPartial = computed(() => collection.value !== null && collection.value.totalBooks > books.value.length)

function handleShowAll(): void {
  showKeptOnly(false)
}

function handleShowKept(): void {
  showKeptOnly(true)
}
</script>

<template>
  <OfflinePageShell :title="collection?.name" :description="collection?.description" :back="backRoute" :full-page="fullPage">
    <p v-if="loading" class="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> {{ t('common.loading') }}
    </p>
    <p v-else-if="!collection" class="py-6 text-sm text-muted-foreground">{{ t('offlineReading.library.collectionMissing') }}</p>
    <template v-else>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="h-8 rounded-full border px-3 text-sm"
          :class="keptOnly ? 'border-input text-muted-foreground hover:bg-muted' : 'border-primary text-primary'"
          :aria-pressed="!keptOnly"
          @click="handleShowAll"
        >
          {{ t('offlineReading.library.allBooks', { count: books.length }) }}
        </button>
        <button
          type="button"
          class="h-8 rounded-full border px-3 text-sm"
          :class="keptOnly ? 'border-primary text-primary' : 'border-input text-muted-foreground hover:bg-muted'"
          :aria-pressed="keptOnly"
          data-testid="offline-shelf-kept"
          @click="handleShowKept"
        >
          {{ t('offlineReading.library.keptBooks', { count: keptCount }) }}
        </button>
      </div>
      <p v-if="isPartial" class="text-xs text-muted-foreground">
        {{ t('offlineReading.library.partial', { shown: books.length, total: collection.totalBooks }) }}
      </p>
      <p v-if="shown.length === 0" class="py-6 text-sm text-muted-foreground">
        {{ keptOnly ? t('offlineReading.library.noneKept') : t('offlineReading.library.emptyCollection') }}
      </p>
      <ul v-else class="divide-y divide-border rounded-lg border border-border bg-card">
        <OfflineShelfRow
          v-for="book in shown"
          :key="book.id"
          :book="book"
          :thumbnail="thumbnails.get(book.id) ?? null"
          :kept-file="keptFile(book.files)"
        />
      </ul>
      <button v-if="hasMore" type="button" class="h-9 w-full rounded-md border border-input text-sm hover:bg-muted" @click="showMore">
        {{ t('offlineReading.library.showMore') }}
      </button>
    </template>
  </OfflinePageShell>
</template>
