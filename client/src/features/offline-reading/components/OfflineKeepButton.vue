<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { CloudDownload, CloudCheck, Loader2 } from '@lucide/vue'
import { getPrimaryBookFile, type BookDetail } from '@bookorbit/types'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { canKeepOffline, type OfflineBookInput } from '../lib/offline-books'
import { useOfflineBook } from '../composables/useOfflineBook'

const props = defineProps<{ book: BookDetail }>()

const input = computed<OfflineBookInput | null>(() => {
  const primary = getPrimaryBookFile(props.book.files)
  const file = primary && canKeepOffline(primary.format) ? primary : props.book.files.find((f) => canKeepOffline(f.format))
  if (!file?.format) return null
  return {
    fileId: file.id,
    bookId: props.book.id,
    format: file.format,
    title: props.book.title ?? props.book.folderPath.split('/').pop() ?? `Book ${props.book.id}`,
    authors: props.book.authors.map((a) => a.name),
  }
})

const { kept, busy, supported, keep, remove, error } = useOfflineBook(input)

const label = computed(() => {
  if (!supported.value) return 'Only EPUB, MOBI, AZW3, FB2 and PDF books can be kept offline'
  if (busy.value) return kept.value ? 'Removing from this device' : 'Saving to this device'
  return kept.value ? 'Kept offline on this device. Click to remove it' : 'Keep offline: read this book without a connection'
})

async function handleClick(): Promise<void> {
  if (kept.value) {
    await remove()
    toast.success('Removed from this device')
    return
  }
  if (await keep()) toast.success('Kept offline. You can read it without a connection.')
  else toast.error(error.value ?? 'Could not keep this book offline')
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
