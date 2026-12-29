import { watch } from 'vue'
import { toast } from 'vue-sonner'
import { useAuth } from '@/features/auth/composables/useAuth'
import { useSessionBootstrap } from '@/features/auth/composables/useSessionBootstrap'
import { i18n } from '@/i18n'
import { installLibraryCache } from './composables/useLibraryCache'
import { claimUnownedRecords } from './lib/offline-legacy'
import { pruneMarkLists } from './lib/marks-store'
import { announceOfflineBooksChange, onOfflineBooksChange } from './lib/offline-books'
import { copyMissingMarks, flushHeldMarks, onMarksRejected } from './lib/offline-marks'
import { setOfflineOwner } from './lib/offline-owner'
import { installOfflineProgressSync } from './lib/offline-progress'

const START_DELAY_MS = 5_000

/** Sends bookmarks and highlights made offline when the device or the app comes back, and once at startup. */
function installOfflineMarksSync(): void {
  const flush = () => void flushHeldMarks()
  window.addEventListener('online', flush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) flush()
  })
  setTimeout(() => void flushHeldMarks().then(() => copyMissingMarks().catch(() => {})), START_DELAY_MS)
  onOfflineBooksChange(() => void pruneMarkLists().catch(() => {}))
  onMarksRejected((count) => toast.error(i18n.global.t('offlineReading.marksRejected', { count })))
}

/** Ties the device store to whoever is signed in, and starts sending what was held offline. */
export function installOfflineReading(): void {
  const { user } = useAuth()
  watch(
    () => user.value?.id,
    (userId) => {
      if (userId === undefined) return
      setOfflineOwner(userId)
      void claimUnownedRecords(userId)
        .then(announceOfflineBooksChange)
        .catch(() => {})
    },
    // Set before the router opens a page that reads the store.
    { immediate: true, flush: 'sync' },
  )
  installOfflineProgressSync()
  installOfflineMarksSync()
  installLibraryCache()
  const { retryNow } = useSessionBootstrap()
  window.addEventListener('online', () => void retryNow())
}
