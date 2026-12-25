<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BookWithoutFile } from '@bookorbit/types'

import GetBookPanel from './GetBookPanel.vue'

const props = defineProps<{ book: BookWithoutFile }>()
const emit = defineEmits<{ added: [] }>()
const { t } = useI18n()

const byline = computed(() => {
  const { authors, seriesName, seriesIndex } = props.book
  const series = seriesName && seriesIndex ? t('bookSources.match.series', { series: seriesName, number: seriesIndex }) : seriesName
  return [authors.join(', '), series].filter(Boolean).join(' · ')
})
const best = computed(() => props.book.suggestions[0] ?? null)

function handleAdded() {
  emit('added')
}
</script>

<template>
  <li class="space-y-2 px-4 py-3" data-test="book-without-file">
    <div class="min-w-0">
      <RouterLink :to="{ name: 'book-detail', params: { bookId: book.bookId } }" class="text-sm font-medium text-foreground hover:underline">
        <bdi>{{ book.title || t('bookSources.match.untitled') }}</bdi>
      </RouterLink>
      <p class="truncate text-xs text-muted-foreground">
        <bdi>{{ byline }}</bdi>
      </p>
      <p class="mt-1 break-words text-xs text-muted-foreground">
        {{ best ? t('bookSources.match.best', { name: best.name, score: best.score }) : t('bookSources.bucket.noSuggestions') }}
      </p>
    </div>
    <GetBookPanel :book-id="book.bookId" :title="book.title" :authors="book.authors" :suggestions="book.suggestions" @added="handleAdded" />
  </li>
</template>
