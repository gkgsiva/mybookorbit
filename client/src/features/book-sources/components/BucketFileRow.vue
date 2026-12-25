<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BucketFile } from '@bookorbit/types'

import { formatBytes } from '@/lib/formatting'

const props = defineProps<{ file: BucketFile; score?: number; showFolder?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ pick: [key: string] }>()
const { t } = useI18n()

const details = computed(() =>
  [props.showFolder ? props.file.folder || t('bookSources.bucket.root') : '', formatBytes(props.file.sizeBytes)].filter(Boolean).join(' · '),
)

function handlePick() {
  emit('pick', props.file.key)
}
</script>

<template>
  <li class="flex items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
    <span
      v-if="score !== undefined"
      class="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
      :class="score >= 90 ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'"
      :title="t('bookSources.bucket.scoreHint')"
    >
      {{ t('bookSources.bucket.score', { score }) }}
    </span>
    <span class="min-w-0 flex-1">
      <span class="block break-words text-xs text-foreground"
        ><bdi>{{ file.name }}</bdi></span
      >
      <span class="block truncate text-[11px] text-muted-foreground" :title="file.key">{{ details }}</span>
    </span>
    <button
      type="button"
      class="min-h-9 shrink-0 rounded-md border border-input px-3 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      :disabled="disabled"
      :aria-label="t('bookSources.bucket.useNamed', { name: file.name })"
      @click="handlePick"
    >
      {{ t('bookSources.bucket.use') }}
    </button>
  </li>
</template>
