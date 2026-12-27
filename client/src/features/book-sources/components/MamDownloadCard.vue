<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Loader2 } from '@lucide/vue'
import type { MamDownload } from '@bookorbit/types'

import { formatBytes } from '@/lib/formatting'

const props = defineProps<{ download: MamDownload }>()
const emit = defineEmits<{ choose: [path: string]; stop: [] }>()
const { t } = useI18n()

const failed = computed(() => props.download.state === 'error')
const choosing = computed(() => props.download.state === 'choose')
const hasProgress = computed(() => props.download.state === 'downloading' || choosing.value)
/** Too late to stop once the file is on its way into the book. */
const stoppable = computed(() => props.download.state !== 'adding' && props.download.state !== 'copied')
const status = computed(() =>
  t(`bookSources.mam.state.${props.download.state}`, { percent: props.download.percent, reason: props.download.error ?? '' }),
)

const nameOf = (path: string) => path.split('/').pop() ?? path

function handleChoose(path: string) {
  emit('choose', path)
}

function handleStop() {
  emit('stop')
}
</script>

<template>
  <div class="space-y-2 rounded-lg border border-border p-3 text-xs" data-test="mam-download">
    <div class="flex items-start gap-2">
      <div class="min-w-0 flex-1 space-y-1" role="status">
        <p class="break-words text-sm font-medium text-foreground">
          <bdi>{{ download.title }}</bdi>
        </p>
        <p class="flex items-start gap-1.5" :class="failed ? 'text-destructive' : 'text-muted-foreground'">
          <Loader2 v-if="!failed && !choosing" class="mt-px size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
          <bdi class="min-w-0 break-words" data-test="mam-status">{{ status }}</bdi>
        </p>
        <p v-if="!failed && download.error" class="break-words text-destructive">
          <bdi>{{ t('bookSources.mam.retrying', { reason: download.error }) }}</bdi>
        </p>
        <p v-if="download.helperQuiet" class="text-destructive">{{ t('bookSources.mam.helperQuiet') }}</p>
        <p v-if="!failed && !choosing" class="text-muted-foreground">{{ t('bookSources.mam.background') }}</p>
      </div>
      <button
        v-if="stoppable"
        type="button"
        class="min-h-9 shrink-0 rounded-md border border-input px-3 font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :title="failed ? undefined : t('bookSources.mam.stopHint')"
        data-test="mam-stop"
        @click="handleStop"
      >
        {{ failed ? t('bookSources.mam.dismiss') : t('bookSources.mam.stop') }}
      </button>
    </div>
    <div
      v-if="hasProgress"
      class="h-1.5 overflow-hidden rounded-full bg-muted"
      role="progressbar"
      :aria-label="t('bookSources.mam.progress')"
      :aria-valuenow="download.percent"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <div class="h-full bg-primary" :style="{ width: `${download.percent}%` }" />
    </div>
    <ul v-if="choosing" class="max-h-72 space-y-1 overflow-y-auto">
      <li v-for="file in download.files" :key="file.path" class="flex items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
        <span class="min-w-0 flex-1 break-words text-foreground"
          ><bdi>{{ nameOf(file.path) }}</bdi> <span class="text-muted-foreground">{{ formatBytes(file.sizeBytes) }}</span></span
        >
        <button
          type="button"
          class="min-h-9 shrink-0 rounded-md border border-input px-3 font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :aria-label="t('bookSources.mam.useNamed', { name: nameOf(file.path) })"
          @click="handleChoose(file.path)"
        >
          {{ t('bookSources.mam.use') }}
        </button>
      </li>
    </ul>
  </div>
</template>
