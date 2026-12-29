<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SeriesSection } from '@/features/book/lib/series-sections'

const props = defineProps<{
  section: SeriesSection
  /** More books of this section may still have to load, so its numbers are not known yet. */
  partial?: boolean
}>()

const { t } = useI18n()

const title = computed(() => {
  if (props.section.kind === 'standalone') return t('collection.preview.standaloneBooks')
  return props.section.name ?? t('collection.preview.series')
})
const facts = computed(() => {
  if (props.partial || props.section.kind === 'allSeries') return ''
  const { books } = props.section
  const withoutFiles = books.filter((book) => !book.collapsedSeries && book.files.length === 0).length
  return [
    t('collection.preview.bookCount', { count: books.length }),
    withoutFiles > 0 ? t('collection.sections.withoutFiles', { count: withoutFiles }) : '',
  ]
    .filter(Boolean)
    .join(' · ')
})
</script>

<template>
  <div class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
    <h2 class="min-w-0 break-words text-base font-semibold text-foreground">
      <RouterLink
        v-if="section.seriesId !== null"
        :to="{ name: 'series-detail', params: { seriesId: section.seriesId } }"
        class="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {{ title }}
      </RouterLink>
      <template v-else>{{ title }}</template>
    </h2>
    <p v-if="facts" class="text-xs tabular-nums text-muted-foreground">{{ facts }}</p>
  </div>
</template>
