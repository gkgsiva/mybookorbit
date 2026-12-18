import { computed, reactive, ref, shallowRef, toValue, type MaybeRefOrGetter } from 'vue'
import { toast } from 'vue-sonner'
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

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function announce(source: OfflineBatchSource, result: OfflineBatchResult): void {
  const kept = `${plural(result.succeeded, 'book')} of ${source.name} kept offline`
  if (result.outOfSpace) toast.error(`${kept}. The device ran out of space for more.`)
  else if (result.cancelled) toast.info(`Stopped. ${kept}.`)
  else if (result.succeeded === 0 && result.failures.length > 0) toast.error(`No book of ${source.name} could be saved.`)
  else if (result.failures.length > 0) toast.warning(`${kept}. ${plural(result.failures.length, 'book')} could not be saved.`)
  else toast.success(`${kept}.`)
}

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
      toast.success(`${plural(removed, 'book')} of ${current.name} removed from this device.`)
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
