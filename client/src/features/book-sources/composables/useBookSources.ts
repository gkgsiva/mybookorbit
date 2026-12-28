import { computed, ref } from 'vue'
import { Permission, type BookSources } from '@bookorbit/types'

import { usePermissions } from '@/features/auth/composables/usePermissions'
import { fetchBookSources } from '../api/book-sources.api'

const sources = ref<BookSources | null>(null)
let inflight: Promise<void> | null = null

/** Makes the next book that is opened ask the server again. */
export function forgetBookSources() {
  sources.value = null
}

/** How this server can get files for books. Stays null for people who may not use it. */
export function useBookSources() {
  const { hasPermission } = usePermissions()
  const allowed = computed(() => hasPermission(Permission.ManageLibraries) && hasPermission(Permission.LibraryUpload))

  async function ensureSources(): Promise<void> {
    if (!allowed.value || sources.value) return
    inflight ??= fetchBookSources()
      .then((loaded) => {
        sources.value = loaded
      })
      // Without an answer the buttons stay away; adding a file from the device still works.
      .catch(() => undefined)
      .finally(() => {
        inflight = null
      })
    await inflight
  }

  return { sources: computed(() => (allowed.value ? sources.value : null)), ensureSources }
}
