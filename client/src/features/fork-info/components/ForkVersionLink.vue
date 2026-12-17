<script setup lang="ts">
import { useForkInfo } from '../composables/useForkInfo'

const emit = defineEmits<{ navigate: [] }>()
const { info } = useForkInfo()

function handleClick(): void {
  emit('navigate')
}
</script>

<template>
  <RouterLink
    v-if="info"
    to="/about-build"
    class="inline-flex shrink-0 items-center rounded-md px-1 text-[12.5px] font-medium text-muted-foreground outline-hidden transition-colors duration-150 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
    :title="`Fork ${info.forkVersion} on ${info.base.name} ${info.base.version}: what changed`"
    data-testid="fork-version-link"
    @click="handleClick"
  >
    fork {{ info.forkVersion }}
  </RouterLink>
</template>
