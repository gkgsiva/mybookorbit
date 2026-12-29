<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CloudCheck, CloudDownload, Loader2, ShieldCheck, ShieldAlert, Trash2, X } from '@lucide/vue'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { outlineButton } from '@/components/browse-header/browse-header'
import { formatBytes } from '@/lib/formatting'
import { cn } from '@/lib/utils'
import type { OfflineBatchSource } from '../lib/offline-batch'
import { useLibraryCache } from '../composables/useLibraryCache'
import { useOfflineBatch } from '../composables/useOfflineBatch'

const { t } = useI18n()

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

const title = computed(() => (props.source.kind === 'series' ? t('offlineReading.batch.seriesTitle') : t('offlineReading.batch.collectionTitle')))
const percent = computed(() => (progress.value.total > 0 ? Math.round((progress.value.done / progress.value.total) * 100) : 0))
const keepCount = computed(() => plan.value?.toKeep.length ?? 0)
const keptCount = computed(() => plan.value?.keptFileIds.length ?? 0)
const failures = computed(() => lastResult.value?.failures ?? [])
const shownFailures = computed(() => failures.value.slice(0, 5))

const triggerLabel = computed(() => {
  if (runningHere.value) return t('offlineReading.batch.progress', { done: progress.value.done, total: progress.value.total })
  return allKept.value ? t('offlineReading.batch.kept') : t('offlineReading.batch.keep')
})

const progressLabel = computed(() => {
  const { done, total, current } = progress.value
  const position = Math.min(done + 1, total)
  if (phase.value === 'removing') return t('offlineReading.batch.removing', { done: position, total })
  return current ? t('offlineReading.batch.savingBook', { done: position, total, title: current }) : t('offlineReading.batch.saving', { done, total })
})

const planSummary = computed(() => {
  const current = plan.value
  if (!current) return []
  const parts = [
    props.source.kind === 'series'
      ? t('offlineReading.batch.inSeries', { count: current.totalBooks })
      : t('offlineReading.batch.inCollection', { count: current.totalBooks }),
  ]
  if (current.keptFileIds.length > 0) parts.push(t('offlineReading.batch.alreadyKept', { count: current.keptFileIds.length }))
  if (current.withoutFile > 0) parts.push(t('offlineReading.batch.withoutFile', { count: current.withoutFile }))
  if (current.unsupported > 0) parts.push(t('offlineReading.batch.unsupported', { count: current.unsupported }))
  return parts
})

const keepLabel = computed(() => {
  const bytes = plan.value?.bytesToKeep ?? 0
  return bytes > 0
    ? t('offlineReading.batch.keepCountSize', { count: keepCount.value, size: formatBytes(bytes) })
    : t('offlineReading.batch.keepCount', { count: keepCount.value })
})

const removeLabel = computed(() =>
  confirmingRemove.value
    ? t('offlineReading.batch.confirmRemove', { count: keptCount.value })
    : t('offlineReading.batch.remove', { count: keptCount.value }),
)

const failuresLabel = computed(() =>
  lastResult.value?.outOfSpace
    ? t('offlineReading.batch.failuresNoSpace', { count: failures.value.length })
    : t('offlineReading.batch.failures', { count: failures.value.length }),
)

const storageLine = computed(() => {
  const info = storage.value
  if (!info || info.usageBytes === null) return null
  const used = formatBytes(info.usageBytes)
  return info.quotaBytes
    ? t('offlineReading.storage.usedOf', { used, quota: formatBytes(info.quotaBytes) })
    : t('offlineReading.storage.used', { used })
})

const { updateVisitedCollection } = useLibraryCache()

// Keeping books makes this browser an offline one, so the list they belong to is copied with them.
watch(
  [() => props.source.id, runningHere],
  ([id, running]) => {
    if (props.source.kind === 'collection' && !running) void updateVisitedCollection(id)
  },
  { immediate: true },
)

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
        :aria-label="title"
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
        <p class="font-semibold text-foreground">{{ title }}</p>
        <p class="mt-0.5 text-xs text-muted-foreground">{{ t('offlineReading.batch.description') }}</p>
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
          <X class="size-3.5" aria-hidden="true" /> {{ t('offlineReading.batch.stop') }}
        </button>
        <p v-if="phase === 'keeping'" class="text-xs text-muted-foreground">{{ t('offlineReading.batch.leavePage') }}</p>
      </div>

      <template v-else>
        <p v-if="planning && !plan" class="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 class="size-3.5 motion-safe:animate-spin" aria-hidden="true" /> {{ t('offlineReading.batch.checking') }}
        </p>
        <p v-else-if="planError" class="text-xs text-destructive">{{ planError }}</p>
        <template v-else-if="plan">
          <ul class="text-xs text-muted-foreground" data-testid="offline-keep-all-summary">
            <li v-for="line in planSummary" :key="line">{{ line }}</li>
          </ul>
          <p v-if="busyElsewhere" class="text-xs text-muted-foreground">{{ t('offlineReading.batch.busyElsewhere') }}</p>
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
              {{ keepLabel }}
            </button>
            <p v-else-if="keptCount > 0" class="flex items-center gap-1.5 text-xs text-primary">
              <CloudCheck class="size-3.5" aria-hidden="true" /> {{ t('offlineReading.batch.allKept') }}
            </p>
            <p v-else class="text-xs text-muted-foreground">{{ t('offlineReading.batch.nothingToKeep') }}</p>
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
              {{ removeLabel }}
            </button>
          </div>
        </template>
      </template>

      <div v-if="lastResult && !runningHere && failures.length > 0" class="space-y-1 rounded-md border border-border p-2 text-xs">
        <p class="font-medium text-foreground">{{ failuresLabel }}</p>
        <ul class="space-y-0.5 text-muted-foreground">
          <li v-for="failure in shownFailures" :key="failure.title" class="truncate">{{ failure.title }}: {{ failure.message }}</li>
        </ul>
        <p v-if="failures.length > shownFailures.length" class="text-muted-foreground">
          {{ t('offlineReading.batch.moreFailures', { count: failures.length - shownFailures.length }) }}
        </p>
      </div>

      <div v-if="storage" class="space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
        <p v-if="storageLine" data-testid="offline-keep-all-storage">{{ storageLine }}</p>
        <p v-if="storage.persisted" class="flex items-center gap-1.5">
          <ShieldCheck class="size-3.5 shrink-0" aria-hidden="true" /> {{ t('offlineReading.storage.protected') }}
        </p>
        <p v-else class="flex items-center gap-1.5">
          <ShieldAlert class="size-3.5 shrink-0" aria-hidden="true" /> {{ t('offlineReading.storage.unprotected') }}
        </p>
      </div>
    </PopoverContent>
  </Popover>
</template>
