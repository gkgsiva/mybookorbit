import { computed } from 'vue'
import type { AccessLevel } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useLibraries } from '@/features/library/composables/useLibraries'

const CREATE_LEVELS: ReadonlySet<AccessLevel | null | undefined> = new Set<AccessLevel>(['editor', 'owner'])

export function useCollectionPermissions() {
  const { isSuperuser } = usePermissions()
  const { libraries } = useLibraries()

  function canCreateCollectionIn(libraryId: number | null | undefined): boolean {
    if (isSuperuser.value) return true
    return CREATE_LEVELS.has(libraries.value.find((library) => library.id === libraryId)?.accessLevel)
  }

  const canCreateCollection = computed(() => isSuperuser.value || libraries.value.some((library) => canCreateCollectionIn(library.id)))

  return { canCreateCollection, canCreateCollectionIn }
}
