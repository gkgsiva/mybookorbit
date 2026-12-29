<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookOpen } from '@lucide/vue'
import { getLibraryCachedAt } from '../lib/library-cache'
import { listOfflineFileIds } from '../lib/offline-books'

const { t } = useI18n()
const count = ref(0)
const hasCopy = ref(false)

onMounted(async () => {
  count.value = (await listOfflineFileIds()).length
  hasCopy.value = (await getLibraryCachedAt()) !== null
})
</script>

<template>
  <RouterLink
    v-if="count > 0 || hasCopy"
    :to="{ name: 'offline-books' }"
    class="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-muted"
    data-testid="offline-books-link"
  >
    <BookOpen class="size-4" aria-hidden="true" /> {{ count > 0 ? t('offlineReading.readOffline', { count }) : t('offlineReading.library.browse') }}
  </RouterLink>
</template>
