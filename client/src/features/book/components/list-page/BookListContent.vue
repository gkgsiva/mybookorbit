<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatNumber } from '@/i18n/formatters'
import type { SortSpec } from '@bookorbit/types'
import BookListRow from '@/features/book/components/BookListRow.vue'
import JumpRail from '@/features/book/components/JumpRail.vue'
import VirtualBookGrid from '@/features/book/components/VirtualBookGrid.vue'
import VirtualBookTable from '@/features/book/components/VirtualBookTable.vue'
import { seriesSections } from '@/features/book/lib/series-sections'
import SeriesSectionHeading from './SeriesSectionHeading.vue'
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
    /** Gives each series its own section, and standalone books one, while the listing is sorted by series. */
    groupBySeries?: boolean
  }>(),
  { groupBySeries: false },
)

const { t } = useI18n()

const sections = computed(() =>
  props.groupBySeries && props.page.tableSort[0]?.field === 'series'
    ? seriesSections(props.page.contiguousPrefix, props.page.effectiveCollapseEnabled)
    : null,
)
const gridSections = computed(() => (props.page.effectiveViewMode === 'grid' ? sections.value : null))
const listSections = computed(() => sections.value ?? [{ key: 'all', books: props.page.contiguousPrefix }])
const loadsByScrolling = computed(() => props.page.effectiveViewMode === 'list' || gridSections.value !== null)

function isPartial(index: number): boolean {
  return props.page.hasMorePrefix && index === (sections.value?.length ?? 0) - 1
}
</script>

<template>
  <div v-if="gridSections" class="space-y-8">
    <section v-for="(section, index) in gridSections" :key="section.key">
      <SeriesSectionHeading :section="section" :partial="isPartial(index)" class="mb-3" />
      <VirtualBookGrid
        :books="section.books"
        :cover-size="page.coverSize"
        :grid-gap="page.gridGap"
        :selection-mode="page.selectionMode"
        :is-selected="page.isSelected"
        :media-kind="page.gridMediaKind"
        :virtualized="false"
        :allow-move-to-library="true"
        @action="page.handleBookAction"
        @select="page.handleSelect"
      />
    </section>
  </div>

  <VirtualBookGrid
    v-else-if="page.effectiveViewMode === 'grid' && page.books.length > 0"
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
    <template v-for="(section, index) in listSections" :key="section.key">
      <SeriesSectionHeading
        v-if="'kind' in section"
        :section="section"
        :partial="isPartial(index)"
        class="sticky top-0 z-10 bg-background/95 px-4 py-2 backdrop-blur"
      />
      <BookListRow
        v-for="book in section.books"
        :key="book.id"
        :book="book"
        :selection-mode="page.selectionMode"
        :selected="page.isSelected(book.id)"
        :allow-move-to-library="true"
        @select="page.handleSelect(book.id, $event)"
        @action="page.handleBookAction(book, $event)"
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

  <div v-if="loadsByScrolling" :ref="page.bindSentinel" class="mt-4 flex h-8 items-center justify-center">
    <span v-if="page.loading" class="text-xs text-muted-foreground">{{ t('common.loading') }}</span>
    <span v-else-if="!page.hasMorePrefix && page.contiguousPrefix.length > 0" class="text-xs text-muted-foreground">
      {{ t('views.bookView.allBooksLoaded', { count: formatNumber(page.workTotal) }) }}
    </span>
  </div>

  <JumpRail
    :visible="page.railVisible && !gridSections"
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
