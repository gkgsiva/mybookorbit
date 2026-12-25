<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { CloudDownload } from '@lucide/vue'

const emit = defineEmits<{ navigate: [] }>()

const { t } = useI18n()

function handleClick(): void {
  emit('navigate')
}
</script>

<template>
  <RouterLink
    :to="{ name: 'offline-books' }"
    class="inline-flex h-6 min-w-6 items-center gap-1.5 rounded-md text-[12.5px] font-medium text-muted-foreground group-data-[collapsible=icon]:justify-center outline-hidden transition-colors duration-150 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
    :title="t('offlineReading.link')"
    :aria-label="t('offlineReading.link')"
    data-testid="offline-books-sidebar-link"
    @click="handleClick"
  >
    <CloudDownload class="size-3.5 shrink-0" aria-hidden="true" />
    <span class="truncate group-data-[collapsible=icon]:hidden">{{ t('offlineReading.page.title') }}</span>
  </RouterLink>
</template>
