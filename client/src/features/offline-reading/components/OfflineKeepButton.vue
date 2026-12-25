<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { CloudDownload, CloudCheck, Loader2 } from '@lucide/vue'
import type { BookDetail } from '@bookorbit/types'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { pickOfflineFile, type OfflineBookInput } from '../lib/offline-books'
import { useOfflineBook } from '../composables/useOfflineBook'

const { t } = useI18n()
const props = defineProps<{ book: BookDetail }>()

const input = computed<OfflineBookInput | null>(() => {
  const file = pickOfflineFile(props.book.files)
  if (!file) return null
  return {
    fileId: file.id,
    bookId: props.book.id,
    format: file.format,
    title: props.book.title ?? props.book.folderPath?.split('/').pop() ?? t('offlineReading.bookFallback', { id: props.book.id }),
    authors: props.book.authors.map((a) => a.name),
  }
})

const { kept, busy, supported, keep, remove, error } = useOfflineBook(input)

const label = computed(() => {
  if (props.book.files.length === 0) return t('offlineReading.book.noFile')
  if (!supported.value) return t('offlineReading.book.unsupported')
  if (busy.value) return kept.value ? t('offlineReading.book.removing') : t('offlineReading.book.saving')
  return kept.value ? t('offlineReading.book.kept') : t('offlineReading.book.keep')
})

async function handleClick(): Promise<void> {
  if (kept.value) {
    await remove()
    toast.success(t('offlineReading.book.removed'))
    return
  }
  if (await keep()) toast.success(t('offlineReading.book.saved'))
  else toast.error(error.value ?? t('offlineReading.book.failed'))
}
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <button
        type="button"
        class="flex flex-1 items-center justify-center h-9 rounded-md border border-input bg-background text-sm hover:bg-muted transition-colors disabled:opacity-50"
        :class="kept ? 'text-primary' : ''"
        :disabled="!supported || busy"
        :aria-label="label"
        :aria-pressed="kept"
        data-testid="offline-keep"
        @click="handleClick"
      >
        <Loader2 v-if="busy" class="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
        <CloudCheck v-else-if="kept" class="size-3.5" aria-hidden="true" />
        <CloudDownload v-else class="size-3.5" aria-hidden="true" />
      </button>
    </TooltipTrigger>
    <TooltipContent>{{ label }}</TooltipContent>
  </Tooltip>
</template>
