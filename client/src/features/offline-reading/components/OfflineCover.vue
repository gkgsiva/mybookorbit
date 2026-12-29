<script setup lang="ts">
import BookCoverPlaceholder from '@/features/book/components/BookCoverPlaceholder.vue'

defineProps<{
  title: string
  authors: readonly string[]
  url: string | null
}>()
</script>

<template>
  <span class="relative block aspect-2/3 shrink-0 overflow-hidden rounded bg-muted">
    <img v-if="url" :src="url" alt="" class="size-full object-cover" />
    <BookCoverPlaceholder v-else :title="title" :authors="authors" :author-line="authors[0]" :seed="title" class="size-full" />
  </span>
</template>
