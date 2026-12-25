import { ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { CloudBookFolder } from '@bookorbit/types'

import { api } from '@/lib/api'
import { useAppInfo } from '@/features/settings/composables/useAppInfo'

/** The book's folder in cloud storage; stays null when files are on the server's own disk. */
export function useBookCloudFolder(bookId: MaybeRefOrGetter<number>) {
  const { cloudStorage, ensureAppInfo } = useAppInfo()
  const path = ref<string | null>(null)
  let latest = 0

  async function load(id: number) {
    const request = ++latest
    path.value = null
    await ensureAppInfo()
    if (!cloudStorage.value || request !== latest) return
    try {
      const response = await api(`/api/v1/cloud-storage/books/${id}/folder`)
      if (!response.ok) return
      const folder = (await response.json()) as CloudBookFolder
      if (request === latest) path.value = folder.path
    } catch {
      // Only informational: the files stay usable without it.
    }
  }

  watch(() => toValue(bookId), load, { immediate: true })

  return { path }
}
