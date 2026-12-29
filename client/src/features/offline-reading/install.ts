import { watch } from 'vue'
import { useAuth } from '@/features/auth/composables/useAuth'
import { useSessionBootstrap } from '@/features/auth/composables/useSessionBootstrap'
import { installLibraryCache } from './composables/useLibraryCache'
import { claimUnownedRecords } from './lib/offline-legacy'
import { announceOfflineBooksChange } from './lib/offline-books'
import { setOfflineOwner } from './lib/offline-owner'
import { installOfflineProgressSync } from './lib/offline-progress'

/** Ties the device store to whoever is signed in, and starts sending held reading positions. */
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
  installLibraryCache()
  const { retryNow } = useSessionBootstrap()
  window.addEventListener('online', () => void retryNow())
}
