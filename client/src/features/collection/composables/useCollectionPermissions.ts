import { computed } from 'vue'
import type { Collection } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useLibraries } from '@/features/library/composables/useLibraries'

/**
 * Whoever can edit a library makes any kind of collection in it. Everyone else who can open it makes
 * personal ones: private, hand-picked, and only from books that have files.
 */
export function useCollectionPermissions() {
  const { isSuperuser } = usePermissions()
  const { libraries } = useLibraries()

  const canCreateCollection = computed(() => isSuperuser.value || libraries.value.length > 0)

  function canEditLibrary(libraryId: number | null | undefined): boolean {
    if (isSuperuser.value) return true
    const level = libraries.value.find((library) => library.id === libraryId)?.accessLevel
    return level === 'editor' || level === 'owner'
  }

  /** False until the libraries are loaded, so nobody is told about limits that are not theirs. */
  function isPersonalLibrary(libraryId: number | null | undefined): boolean {
    return !canEditLibrary(libraryId) && libraries.value.some((library) => library.id === libraryId)
  }

  function isPersonalCollection(collection: Pick<Collection, 'libraryId'> | null | undefined): boolean {
    return isPersonalLibrary(collection?.libraryId)
  }

  const canEditAnyLibrary = computed(() => isSuperuser.value || libraries.value.some((library) => canEditLibrary(library.id)))

  return { canCreateCollection, canEditAnyLibrary, canEditLibrary, isPersonalLibrary, isPersonalCollection }
}
