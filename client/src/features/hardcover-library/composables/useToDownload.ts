import { computed } from 'vue'
import { useHardcoverLibraryIds } from './useHardcoverLibraryIds'

let requested = false

/**
 * A book of a Hardcover library without a file is waiting to be downloaded or matched, not lost:
 * book cards show it as "To download" instead of upstream's missing-file warning.
 */
export function useToDownload(book: () => { status?: string | null; libraryId?: number | null }) {
  const { ids, load } = useHardcoverLibraryIds()
  if (!requested) {
    requested = true
    void load()
  }
  return computed(() => {
    const { status, libraryId } = book()
    return status === 'missing' && libraryId != null && ids.value.has(libraryId)
  })
}
