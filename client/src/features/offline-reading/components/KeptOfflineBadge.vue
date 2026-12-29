<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CloudCheck } from '@lucide/vue'
import { useKeptFiles } from '../composables/useKeptFiles'

const props = defineProps<{
  files: readonly { id: number }[] | undefined
  /** Sits on a cover, where the colors have to hold against any artwork. */
  onCover?: boolean
}>()

const { t } = useI18n()
const { keptFile } = useKeptFiles()
const kept = computed(() => keptFile(props.files) !== null)
</script>

<template>
  <span
    v-if="kept"
    class="inline-flex shrink-0 items-center justify-center rounded-full"
    :class="onCover ? 'bg-black/60 p-1 text-white' : 'text-primary'"
    role="img"
    :aria-label="t('offlineReading.library.onDevice')"
    :title="t('offlineReading.library.onDevice')"
    data-testid="kept-offline-badge"
  >
    <CloudCheck :class="onCover ? 'size-3' : 'size-4'" aria-hidden="true" />
  </span>
</template>
