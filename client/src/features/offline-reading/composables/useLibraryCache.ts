import { readonly, ref, shallowRef } from 'vue'
import { useAuth } from '@/features/auth/composables/useAuth'
import { isInstalledApp } from '@/features/pwa/lib/install-platform'
import { getCachedCollection, getLibraryCachedAt } from '../lib/library-cache'
import { cacheLibrary, cacheOneCollection } from '../lib/library-sync'
import { listOfflineFileIds } from '../lib/offline-books'
import { onOfflineOwnerChange } from '../lib/offline-owner'

const FULL_REFRESH_MS = 60 * 60 * 1000
const VISITED_REFRESH_MS = 5 * 60 * 1000
const START_DELAY_MS = 10_000

const cachedAt = shallowRef<string | null>(null)
const updating = ref(false)
const failed = ref(false)
/** Goes up when the copy changed, so an open page reads it again. */
const revision = ref(0)
let controller: AbortController | null = null

onOfflineOwnerChange(() => {
  controller?.abort()
  cachedAt.value = null
  failed.value = false
  revision.value++
})

function olderThan(time: string | null | undefined, age: number): boolean {
  return !time || Date.now() - Date.parse(time) > age
}

/** Browsers that never go offline with BookOrbit are not asked to download every collection. */
async function wantsCopy(): Promise<boolean> {
  return isInstalledApp() || (await getLibraryCachedAt()) !== null || (await listOfflineFileIds()).length > 0
}

/** Copies the collections to this device now. Nothing to do while a copy is running or without a session. */
async function update(work: (signal: AbortSignal) => Promise<void> = cacheLibrary): Promise<void> {
  if (updating.value || !useAuth().user.value || !navigator.onLine) return
  controller = new AbortController()
  const { signal } = controller
  updating.value = true
  failed.value = false
  try {
    await work(signal)
  } catch {
    // The copy from before stays in place.
    failed.value = !signal.aborted
  } finally {
    updating.value = false
    cachedAt.value = await getLibraryCachedAt()
    revision.value++
  }
}

async function updateIfStale(): Promise<void> {
  if (document.visibilityState !== 'visible') return
  if (olderThan(await getLibraryCachedAt(), FULL_REFRESH_MS) && (await wantsCopy())) await update()
}

async function updateVisitedCollection(id: number): Promise<void> {
  const cached = await getCachedCollection(id)
  if (olderThan(cached?.cachedAt, VISITED_REFRESH_MS) && (await wantsCopy())) await update((signal) => cacheOneCollection(id, signal))
}

export function installLibraryCache(): void {
  const check = () => void updateIfStale().catch(() => {})
  setTimeout(check, START_DELAY_MS)
  document.addEventListener('visibilitychange', check)
  window.addEventListener('online', check)
}

/** The copy of the user's collections and their books that is browsed without a connection. */
export function useLibraryCache() {
  async function loadState(): Promise<void> {
    cachedAt.value = await getLibraryCachedAt()
  }
  return {
    cachedAt: readonly(cachedAt),
    updating: readonly(updating),
    failed: readonly(failed),
    revision: readonly(revision),
    loadState,
    update: () => update(),
    updateIfStale,
    updateVisitedCollection,
  }
}
