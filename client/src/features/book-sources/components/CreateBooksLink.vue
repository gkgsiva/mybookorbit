<script setup lang="ts">
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookPlus } from '@lucide/vue'

import { useBookSources } from '../composables/useBookSources'

defineProps<{ libraryId: number }>()
const { t } = useI18n()
const { sources, ensureSources } = useBookSources()

onMounted(ensureSources)
</script>

<template>
  <RouterLink
    v-if="sources?.bucketEnabled"
    :to="{ name: 'library-new-books', params: { id: libraryId } }"
    class="mt-3 inline-flex min-h-11 items-center gap-2 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    data-test="create-books-link"
  >
    <BookPlus class="size-4" aria-hidden="true" /> {{ t('bookSources.create.open') }}
  </RouterLink>
</template>
