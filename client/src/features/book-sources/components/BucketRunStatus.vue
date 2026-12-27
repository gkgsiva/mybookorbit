<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ running: boolean; done: number; total: number; label: string }>()
const progress = computed(() => (props.total > 0 ? Math.round((props.done / props.total) * 100) : 0))
</script>

<template>
  <div class="space-y-1.5" role="status">
    <p class="text-sm text-foreground"><slot /></p>
    <div
      v-if="running && total > 0"
      class="h-1.5 overflow-hidden rounded-full bg-muted"
      role="progressbar"
      :aria-label="label"
      :aria-valuenow="progress"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <div class="h-full bg-primary" :style="{ width: `${progress}%` }" />
    </div>
  </div>
</template>
