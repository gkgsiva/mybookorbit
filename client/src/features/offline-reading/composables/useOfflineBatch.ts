import { computed, reactive, ref, shallowRef, toValue, type MaybeRefOrGetter } from 'vue'
import { toast } from 'vue-sonner'
import { i18n } from '@/i18n'
import {
  planOfflineBatch,
  removeOfflineBatch,
  runOfflineBatch,
  type OfflineBatchPlan,
  type OfflineBatchProgress,
  type OfflineBatchResult,
  type OfflineBatchSource,
} from '../lib/offline-batch'
import { offlineStorageInfo, requestPersistentStorage, type OfflineStorageInfo } from '../lib/offline-books'
import { onOfflineOwnerChange } from '../lib/offline-owner'
import { warmPdfEngine } from './useOfflineBook'

type RunPhase = 'idle' | 'keeping' | 'removing'

/**
 * One run for the whole app, kept outside the page, so leaving a series page does not stop its
 * downloads and coming back shows where they are.
 */
const run = reactive({
  phase: 'idle' as RunPhase,
  source: null as OfflineBatchSource | null,
  progress: { done: 0, total: 0, current: null } as OfflineBatchProgress,
  result: null as OfflineBatchResult | null,
})
let controller: AbortController | null = null

function sameSource(a: OfflineBatchSource | null, b: OfflineBatchSource | null): boolean {
  return !!a && !!b && a.kind === b.kind && a.id === b.id
}

function setProgress(progress: OfflineBatchProgress): void {
  run.progress = progress
}

const t = i18n.global.t

function announce(source: OfflineBatchSource, result: OfflineBatchResult): void {
  const kept = t('offlineReading.batch.result', { count: result.succeeded, name: source.name })
  const failed = result.failures.length
  if (result.outOfSpace) toast.error(`${kept} ${t('offlineReading.batch.resultNoSpace')}`)
  else if (result.cancelled) toast.info(`${t('offlineReading.batch.resultStopped')} ${kept}`)
  else if (result.succeeded === 0 && failed > 0) toast.error(t('offlineReading.batch.resultNone', { name: source.name }))
  else if (failed > 0) toast.warning(`${kept} ${t('offlineReading.batch.failures', { count: failed })}.`)
  else toast.success(kept)
}

// A run belongs to the user who started it; the next one to sign in must not receive its books.
onOfflineOwnerChange(() => {
  controller?.abort()
  run.result = null
})

/** Keeping every book of a series or collection on this device, and removing them again. */
export function useOfflineBatch(sourceInput: MaybeRefOrGetter<OfflineBatchSource | null>) {
  const source = computed(() => toValue(sourceInput))
  const plan = shallowRef<OfflineBatchPlan | null>(null)
  const planning = ref(false)
  const planError = ref<string | null>(null)
  const storage = ref<OfflineStorageInfo | null>(null)

  const runningHere = computed(() => run.phase !== 'idle' && sameSource(run.source, source.value))
  const busyElsewhere = computed(() => run.phase !== 'idle' && !sameSource(run.source, source.value))
  const lastResult = computed(() => (sameSource(run.source, source.value) ? run.result : null))
  const allKept = computed(() => !!plan.value && plan.value.toKeep.length === 0 && plan.value.keptFileIds.length > 0)

  let planToken = 0

  async function refresh(): Promise<void> {
    const current = source.value
    if (!current) return
    const token = ++planToken
    planning.value = true
    planError.value = null
    try {
      const [nextPlan, nextStorage] = await Promise.all([planOfflineBatch(current), offlineStorageInfo()])
      if (token !== planToken) return
      plan.value = nextPlan
      storage.value = nextStorage
    } catch (reason) {
      if (token !== planToken) return
      planError.value = reason instanceof Error ? reason.message : String(reason)
    } finally {
      if (token === planToken) planning.value = false
    }
  }

  async function keepAll(): Promise<void> {
    const current = source.value
    const books = plan.value?.toKeep ?? []
    if (!current || run.phase !== 'idle' || books.length === 0) return
    // Asked first, while the tap still counts as the user's gesture.
    const persisted = requestPersistentStorage()
    controller = new AbortController()
    run.phase = 'keeping'
    run.source = current
    run.result = null
    setProgress({ done: 0, total: books.length, current: null })
    try {
      await persisted
      const result = await runOfflineBatch(books, { signal: controller.signal, onProgress: setProgress })
      if (result.succeeded > 0 && books.some((book) => book.format.toLowerCase() === 'pdf')) await warmPdfEngine()
      run.result = result
      announce(current, result)
    } finally {
      controller = null
      run.phase = 'idle'
      await refresh()
    }
  }

  function cancel(): void {
    controller?.abort()
  }

  async function removeAll(): Promise<void> {
    const current = source.value
    const fileIds = plan.value?.keptFileIds ?? []
    if (!current || run.phase !== 'idle' || fileIds.length === 0) return
    run.phase = 'removing'
    run.source = current
    run.result = null
    setProgress({ done: 0, total: fileIds.length, current: null })
    try {
      const removed = await removeOfflineBatch(fileIds, setProgress)
      toast.success(t('offlineReading.batch.resultRemoved', { count: removed, name: current.name }))
    } finally {
      run.phase = 'idle'
      await refresh()
    }
  }

  return {
    plan,
    planning,
    planError,
    storage,
    phase: computed(() => (runningHere.value ? run.phase : 'idle')),
    progress: computed(() => run.progress),
    runningHere,
    busyElsewhere,
    lastResult,
    allKept,
    refresh,
    keepAll,
    cancel,
    removeAll,
  }
}
