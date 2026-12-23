<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatNumber } from '@/i18n/formatters'
import type { SortSpec } from '@bookorbit/types'
import BookListRow from '@/features/book/components/BookListRow.vue'
import JumpRail from '@/features/book/components/JumpRail.vue'
import VirtualBookGrid from '@/features/book/components/VirtualBookGrid.vue'
import VirtualBookTable from '@/features/book/components/VirtualBookTable.vue'
import type { BookListPage } from '@/features/book/composables/useBookListPage'

/**
 * The books themselves in whichever view is active, the list view's load-more sentinel and the jump
 * rail. The host renders it inside its scrolling `<main>`, after its own empty states.
 */
const props = withDefaults(
  defineProps<{
    page: BookListPage
    /** The sort the table marks as its default; the library default when absent. */
    defaultSort?: SortSpec[]
    groupBySeries?: boolean
  }>(),
  { groupBySeries: false },
)

const { t } = useI18n()

const listEntries = computed(() => {
  const entries: Array<{ kind: 'heading'; key: string; title: string } | { kind: 'book'; key: string; book: BookListPage['books'][number] }> = []
  let previousGroup: string | null = null

  for (const book of props.page.contiguousPrefix) {
    if (props.groupBySeries) {
      const title = book.seriesName?.trim() || t('collection.preview.standaloneBooks')
      const group = book.seriesName?.trim().toLocaleLowerCase() || 'standalone'
      if (group !== previousGroup) {
        entries.push({ kind: 'heading', key: `heading:${group}:${book.id}`, title })
        previousGroup = group
      }
    }
    entries.push({ kind: 'book', key: `book:${book.id}`, book })
  }
  return entries
})
</script>

<template>
  <VirtualBookGrid
    v-if="page.effectiveViewMode === 'grid' && page.books.length > 0"
    :ref="page.bindGrid"
    :books="page.slots"
    :cover-size="page.coverSize"
    :grid-gap="page.gridGap"
    :selection-mode="page.selectionMode"
    :is-selected="page.isSelected"
    :rail-gutter="page.railGutterReserved"
    :rail-gutter-kind="page.bucketKind"
    :media-kind="page.gridMediaKind"
    :allow-move-to-library="true"
    @range="page.handleRange"
    @first-visible-index="page.handleFirstVisibleIndex"
    @action="page.handleBookAction"
    @select="page.handleSelect"
  />

  <div v-if="page.effectiveViewMode === 'list' && page.contiguousPrefix.length > 0" class="flex flex-col divide-y divide-border">
    <template v-for="entry in listEntries" :key="entry.key">
      <h2
        v-if="entry.kind === 'heading'"
        class="sticky top-0 z-10 bg-background/95 px-4 py-2 text-xs font-semibold text-muted-foreground backdrop-blur"
      >
        {{ entry.title }}
      </h2>
      <BookListRow
        v-else
        :book="entry.book"
        :selection-mode="page.selectionMode"
        :selected="page.isSelected(entry.book.id)"
        :allow-move-to-library="true"
        @select="page.handleSelect(entry.book.id, $event)"
        @action="page.handleBookAction(entry.book, $event)"
        @update:book="page.handleTableBookUpdate"
      />
    </template>
  </div>

  <VirtualBookTable
    v-if="page.effectiveViewMode === 'table'"
    :ref="page.bindTable"
    :books="page.slots"
    :in-flight="page.inFlight"
    :sort="page.tableSort"
    :default-sort="defaultSort"
    :loading="page.loading"
    :total="page.total"
    :view-type="page.viewType"
    :selection-mode="page.selectionMode"
    :is-selected="page.isSelected"
    :selected-count="page.selectedCount"
    :initialized="page.booksInitialized"
    :allow-move-to-library="true"
    @update:sort="page.setSortModel"
    @action="page.handleBookAction"
    @select="page.handleSelect"
    @update:book="page.handleTableBookUpdate"
    @visible-range="page.handleRange"
    @first-visible-index="page.handleFirstVisibleIndex"
    @select-all="page.handleSelectAllLoaded"
    @enter-selection="page.enterSelectionMode"
  />

  <div v-if="page.effectiveViewMode === 'list'" :ref="page.bindSentinel" class="mt-4 flex h-8 items-center justify-center">
    <span v-if="page.loading" class="text-xs text-muted-foreground">{{ t('common.loading') }}</span>
    <span v-else-if="!page.hasMorePrefix && page.contiguousPrefix.length > 0" class="text-xs text-muted-foreground">
      {{ t('views.bookView.allBooksLoaded', { count: formatNumber(page.workTotal) }) }}
    </span>
  </div>

  <JumpRail
    :visible="page.railVisible"
    :buckets="page.buckets"
    :kind="page.bucketKind ?? 'letter'"
    :field="page.primarySortField"
    :granularity="page.temporalGranularity"
    :max-slots="page.railCapacity"
    :viewport="page.mainEl"
    :active-key="page.activeBucketKey"
    :template="page.bucketKind === 'letter' ? page.letterTemplate : undefined"
    @jump="page.handleJump"
    @after-leave="page.releaseRailGutter"
  />
</template>
