<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CloudCheck, CloudDownload, Loader2, ShieldCheck, ShieldAlert, Trash2, X } from '@lucide/vue'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { outlineButton } from '@/components/browse-header/browse-header'
import { cn } from '@/lib/utils'
import type { OfflineBatchSource } from '../lib/offline-batch'
import { useOfflineBatch } from '../composables/useOfflineBatch'

const props = defineProps<{
  source: OfflineBatchSource
  buttonClass?: string
  /** Classes for the resting label, such as hiding it on phones where the header is narrow. */
  labelClass?: string
}>()

const { plan, planning, planError, storage, phase, progress, runningHere, busyElsewhere, lastResult, allKept, refresh, keepAll, cancel, removeAll } =
  useOfflineBatch(() => props.source)

const open = ref(false)
const confirmingRemove = ref(false)

const kindLabel = computed(() => (props.source.kind === 'series' ? 'series' : 'collection'))
const percent = computed(() => (progress.value.total > 0 ? Math.round((progress.value.done / progress.value.total) * 100) : 0))
const keepCount = computed(() => plan.value?.toKeep.length ?? 0)
const keptCount = computed(() => plan.value?.keptFileIds.length ?? 0)
const failures = computed(() => lastResult.value?.failures ?? [])
const shownFailures = computed(() => failures.value.slice(0, 5))

const triggerLabel = computed(() => {
  if (runningHere.value) return `${progress.value.done} / ${progress.value.total}`
  if (allKept.value) return 'Kept offline'
  return 'Keep offline'
})

const progressLabel = computed(() => {
  const { done, total, current } = progress.value
  if (phase.value === 'removing') return `Removing ${Math.min(done + 1, total)} of ${total}`
  return current ? `Saving ${Math.min(done + 1, total)} of ${total}: ${current}` : `Saving ${done} of ${total}`
})

const planSummary = computed(() => {
  const current = plan.value
  if (!current) return ''
  const parts = [`${current.totalBooks} ${current.totalBooks === 1 ? 'book' : 'books'} in this ${kindLabel.value}`]
  if (current.keptFileIds.length > 0) parts.push(`${current.keptFileIds.length} already on this device`)
  if (current.unsupported > 0) parts.push(`${current.unsupported} cannot be kept offline (comics, audiobooks or no file)`)
  return parts.join(', ') + '.'
})

const storageLine = computed(() => {
  const info = storage.value
  if (!info || info.usageBytes === null) return null
  const quota = info.quotaBytes ? ` of about ${formatSize(info.quotaBytes)} the browser allows` : ''
  return `This app uses ${formatSize(info.usageBytes)} on this device${quota}.`
})

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

watch(open, (isOpen) => {
  confirmingRemove.value = false
  if (isOpen && !runningHere.value) void refresh()
})

function handleOpenChange(value: boolean): void {
  open.value = value
}

function handleKeepAll(): void {
  confirmingRemove.value = false
  void keepAll()
}

function handleRemoveAll(): void {
  if (!confirmingRemove.value) {
    confirmingRemove.value = true
    return
  }
  confirmingRemove.value = false
  void removeAll()
}

function handleCancel(): void {
  cancel()
}
</script>

<template>
  <Popover :open="open" @update:open="handleOpenChange">
    <PopoverTrigger as-child>
      <button
        type="button"
        :class="cn(outlineButton, buttonClass, allKept && !runningHere ? 'text-primary' : '')"
        :aria-label="`Keep this ${kindLabel} offline`"
        data-testid="offline-keep-all"
      >
        <Loader2 v-if="runningHere" :size="14" class="motion-safe:animate-spin" aria-hidden="true" />
        <CloudCheck v-else-if="allKept" :size="14" aria-hidden="true" />
        <CloudDownload v-else :size="14" class="text-muted-foreground" aria-hidden="true" />
        <span class="tabular-nums" :class="runningHere ? '' : labelClass">{{ triggerLabel }}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" class="w-[min(22rem,calc(100vw-2rem))] space-y-3 text-sm">
      <div>
        <p class="font-semibold text-foreground">Keep this {{ kindLabel }} offline</p>
        <p class="mt-0.5 text-xs text-muted-foreground">Saves every book on this device so the reader opens it without a connection.</p>
      </div>

      <div v-if="runningHere" class="space-y-2" role="status" aria-live="polite">
        <div
          class="h-2 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          :aria-valuenow="percent"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <div class="h-full rounded-full bg-primary transition-[width]" :style="{ width: `${percent}%` }" />
        </div>
        <p class="truncate text-xs text-muted-foreground" data-testid="offline-keep-all-progress">{{ progressLabel }}</p>
        <button
          v-if="phase === 'keeping'"
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input px-3 text-sm hover:bg-muted"
          data-testid="offline-keep-all-cancel"
          @click="handleCancel"
        >
          <X class="size-3.5" aria-hidden="true" /> Stop
        </button>
        <p v-if="phase === 'keeping'" class="text-xs text-muted-foreground">You can leave this page; saving goes on while the app stays open.</p>
      </div>

      <template v-else>
        <p v-if="planning && !plan" class="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 class="size-3.5 motion-safe:animate-spin" aria-hidden="true" /> Checking the books
        </p>
        <p v-else-if="planError" class="text-xs text-destructive">{{ planError }}</p>
        <template v-else-if="plan">
          <p class="text-xs text-muted-foreground" data-testid="offline-keep-all-summary">{{ planSummary }}</p>
          <p v-if="busyElsewhere" class="text-xs text-muted-foreground">Another series or collection is being saved. Wait for it to finish.</p>
          <div class="flex flex-wrap gap-2">
            <button
              v-if="keepCount > 0"
              type="button"
              class="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              :disabled="busyElsewhere || planning"
              data-testid="offline-keep-all-start"
              @click="handleKeepAll"
            >
              <CloudDownload class="size-3.5" aria-hidden="true" />
              Keep {{ keepCount }} {{ keepCount === 1 ? 'book' : 'books'
              }}<template v-if="plan.bytesToKeep > 0"> ({{ formatSize(plan.bytesToKeep) }})</template>
            </button>
            <p v-else-if="keptCount > 0" class="flex items-center gap-1.5 text-xs text-primary">
              <CloudCheck class="size-3.5" aria-hidden="true" /> Every book that can be kept is on this device.
            </p>
            <button
              v-if="keptCount > 0"
              type="button"
              class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input px-3 text-sm hover:bg-muted disabled:opacity-50"
              :class="confirmingRemove ? 'border-destructive text-destructive' : 'text-muted-foreground'"
              :disabled="busyElsewhere || planning"
              data-testid="offline-keep-all-remove"
              @click="handleRemoveAll"
            >
              <Trash2 class="size-3.5" aria-hidden="true" />
              {{ confirmingRemove ? `Tap again to remove ${keptCount}` : `Remove ${keptCount} from this device` }}
            </button>
          </div>
        </template>
      </template>

      <div v-if="lastResult && !runningHere && failures.length > 0" class="space-y-1 rounded-md border border-border p-2 text-xs">
        <p class="font-medium text-foreground">
          {{ failures.length }} {{ failures.length === 1 ? 'book' : 'books' }} could not be saved<template v-if="lastResult.outOfSpace">
            : the device is out of space</template
          >
        </p>
        <ul class="space-y-0.5 text-muted-foreground">
          <li v-for="failure in shownFailures" :key="failure.title" class="truncate">{{ failure.title }}: {{ failure.message }}</li>
        </ul>
        <p v-if="failures.length > shownFailures.length" class="text-muted-foreground">and {{ failures.length - shownFailures.length }} more.</p>
      </div>

      <div v-if="storage" class="space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
        <p v-if="storageLine" data-testid="offline-keep-all-storage">{{ storageLine }}</p>
        <p v-if="storage.persisted" class="flex items-center gap-1.5">
          <ShieldCheck class="size-3.5 shrink-0" aria-hidden="true" /> Kept books are protected from automatic clearing.
        </p>
        <p v-else class="flex items-center gap-1.5">
          <ShieldAlert class="size-3.5 shrink-0" aria-hidden="true" /> The browser may clear kept books if space runs low. Adding the app to the Home
          Screen helps.
        </p>
      </div>
    </PopoverContent>
  </Popover>
</template>
