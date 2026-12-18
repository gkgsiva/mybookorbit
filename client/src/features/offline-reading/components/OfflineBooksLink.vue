<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { BookOpen } from '@lucide/vue'
import { listOfflineBooks } from '../lib/offline-books'

const count = ref(0)

onMounted(async () => {
  count.value = (await listOfflineBooks()).length
})
</script>

<template>
  <RouterLink
    v-if="count > 0"
    :to="{ name: 'offline-books' }"
    class="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-muted"
    data-testid="offline-books-link"
  >
    <BookOpen class="size-4" aria-hidden="true" /> Read {{ count }} offline {{ count === 1 ? 'book' : 'books' }}
  </RouterLink>
</template>
