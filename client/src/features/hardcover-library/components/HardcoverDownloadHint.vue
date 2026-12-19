<script setup lang="ts">
import { Info } from '@lucide/vue'

defineProps<{
  ircEnabled: boolean
  scurryUrl: string | null
}>()
</script>

<template>
  <div v-if="!ircEnabled || !scurryUrl" class="flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="download-hint">
    <Info :size="13" class="mt-px shrink-0" aria-hidden="true" />
    <p>
      <span v-if="!scurryUrl">Open in scurry is hidden until the <code class="font-mono">SCURRY_URL</code> config var is set on the server.</span>
      <span v-if="!ircEnabled"> Get from IRC is off because <code class="font-mono">IRC_ENABLED</code> is set to false on the server. </span>
    </p>
  </div>
</template>
