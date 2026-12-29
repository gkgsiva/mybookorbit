import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { AccessLevel } from '@bookorbit/types'
import { useCollectionPermissions } from '../useCollectionPermissions'

const state = vi.hoisted(() => ({ isSuperuser: false, libraries: [] as Array<{ id: number; accessLevel: AccessLevel | null }> }))

vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ isSuperuser: ref(state.isSuperuser) }) }))
vi.mock('@/features/library/composables/useLibraries', () => ({ useLibraries: () => ({ libraries: ref(state.libraries) }) }))

describe('useCollectionPermissions', () => {
  beforeEach(() => {
    state.isSuperuser = false
    state.libraries = []
  })

  it('gives nothing to someone without a library, and calls no library personal before they are loaded', () => {
    const { canCreateCollection, canEditAnyLibrary, isPersonalLibrary } = useCollectionPermissions()
    expect([canCreateCollection.value, canEditAnyLibrary.value, isPersonalLibrary(1)]).toEqual([false, false, false])
  })

  it('lets a viewer make personal collections', () => {
    state.libraries = [{ id: 1, accessLevel: 'viewer' }]
    const { canCreateCollection, canEditAnyLibrary, isPersonalLibrary } = useCollectionPermissions()
    expect([canCreateCollection.value, canEditAnyLibrary.value, isPersonalLibrary(1)]).toEqual([true, false, true])
  })

  it.each<AccessLevel>(['editor', 'owner'])('decides per library for an %s of one of them', (accessLevel) => {
    state.libraries = [
      { id: 1, accessLevel: 'viewer' },
      { id: 2, accessLevel },
    ]
    const { canEditAnyLibrary, canEditLibrary, isPersonalLibrary, isPersonalCollection } = useCollectionPermissions()
    expect(canEditAnyLibrary.value).toBe(true)
    expect([canEditLibrary(1), canEditLibrary(2)]).toEqual([false, true])
    expect([isPersonalLibrary(1), isPersonalLibrary(2)]).toEqual([true, false])
    expect([isPersonalCollection({ libraryId: 1 }), isPersonalCollection({ libraryId: null })]).toEqual([true, false])
  })

  it('never limits a superuser, whose libraries carry no level', () => {
    state.isSuperuser = true
    state.libraries = [{ id: 1, accessLevel: null }]
    const { canCreateCollection, canEditLibrary, isPersonalLibrary } = useCollectionPermissions()
    expect([canCreateCollection.value, canEditLibrary(1), isPersonalLibrary(1)]).toEqual([true, true, false])
  })
})
