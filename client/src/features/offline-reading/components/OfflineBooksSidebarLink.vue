<script setup lang="ts">
import { CloudDownload } from '@lucide/vue'

const emit = defineEmits<{ navigate: [] }>()

function handleClick(): void {
  emit('navigate')
}
</script>

<template>
  <RouterLink
    :to="{ name: 'offline-books' }"
    class="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors duration-150 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
    title="Offline books on this device"
    aria-label="Offline books on this device"
    data-testid="offline-books-sidebar-link"
    @click="handleClick"
  >
    <CloudDownload class="size-3.5" aria-hidden="true" />
  </RouterLink>
</template>
