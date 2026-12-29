import { readonly, shallowRef } from 'vue'
import { listOfflineFileIds, onOfflineBooksChange } from '../lib/offline-books'
import { onOfflineOwnerChange } from '../lib/offline-owner'

const fileIds = shallowRef<ReadonlySet<number>>(new Set())
let loaded = false

async function load(): Promise<void> {
  fileIds.value = new Set(await listOfflineFileIds())
}

function reload(): void {
  if (loaded) void load()
}

onOfflineBooksChange(reload)
onOfflineOwnerChange(reload)

/** The files kept on this device, shared by every cover that marks them. */
export function useKeptFiles() {
  if (!loaded) {
    loaded = true
    void load()
  }

  function keptFile<F extends { id: number }>(files: readonly F[] | undefined): F | null {
    return files?.find((file) => fileIds.value.has(file.id)) ?? null
  }

  return { keptFileIds: readonly(fileIds), keptFile }
}
