<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { FileAvailabilitySelection } from '@/features/book/lib/attached-file-filter'

defineProps<{ selection: FileAvailabilitySelection }>()

const emit = defineEmits<{ select: [selection: FileAvailabilitySelection] }>()
const { t } = useI18n()

const options: { value: FileAvailabilitySelection; label: string }[] = [
  { value: 'all', label: 'views.library.fileAvailability.all' },
  { value: 'withFiles', label: 'views.library.fileAvailability.withFiles' },
  { value: 'withoutFiles', label: 'views.library.fileAvailability.withoutFiles' },
]

function handleSelect(selection: FileAvailabilitySelection) {
  emit('select', selection)
}
</script>

<template>
  <div role="group" :aria-label="t('views.library.fileAvailability.label')" class="inline-flex min-w-0 items-center gap-1">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      :aria-pressed="selection === option.value"
      class="inline-flex min-h-9 shrink-0 items-center rounded-full border border-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary/45 aria-pressed:bg-primary/12 aria-pressed:text-primary md:min-h-8"
      @click="handleSelect(option.value)"
    >
      {{ t(option.label) }}
    </button>
  </div>
</template>
