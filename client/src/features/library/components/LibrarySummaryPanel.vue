<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LibraryStats } from '@bookorbit/types'

const props = defineProps<{ stats: LibraryStats }>()
const { t } = useI18n()

const summaryItems = computed(() => {
  const { totalKnownBooks, booksWithFiles, metadataOnlyBooks, missingPhysicalFileBooks } = props.stats
  if (totalKnownBooks === undefined || booksWithFiles === undefined || metadataOnlyBooks === undefined || missingPhysicalFileBooks === undefined) {
    return []
  }
  return [
    { key: 'total', text: t('collection.libraryPanel.bookCount', { count: totalKnownBooks }) },
    { key: 'withFiles', text: t('collection.libraryPanel.withFiles', { count: booksWithFiles }) },
    { key: 'metadataOnly', text: t('collection.libraryPanel.metadataOnly', { count: metadataOnlyBooks }) },
    { key: 'missing', text: t('collection.libraryPanel.missingFiles', { count: missingPhysicalFileBooks }) },
  ]
})
</script>

<template>
  <section v-if="summaryItems.length" class="mx-4 mt-4 rounded-lg border border-border bg-card p-4 md:mx-6" :aria-label="t('views.library.title')">
    <h2 class="text-sm font-semibold text-foreground">{{ t('views.library.title') }}</h2>
    <ul class="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <li v-for="item in summaryItems" :key="item.key" class="min-w-0 rounded-md bg-muted/40 px-3 py-2 text-sm font-medium text-foreground">
        {{ item.text }}
      </li>
    </ul>
  </section>
</template>
