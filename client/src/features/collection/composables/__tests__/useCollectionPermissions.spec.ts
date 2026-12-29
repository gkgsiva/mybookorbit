import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { AccessLevel } from '@bookorbit/types'
import { useCollectionPermissions } from '../useCollectionPermissions'

const isSuperuser = ref(false)
const libraries = ref<{ id: number; accessLevel?: AccessLevel | null }[]>([])

vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ isSuperuser }) }))
vi.mock('@/features/library/composables/useLibraries', () => ({ useLibraries: () => ({ libraries }) }))

describe('useCollectionPermissions', () => {
  beforeEach(() => {
    isSuperuser.value = false
    libraries.value = []
  })

  it('refuses a person who can only view', () => {
    libraries.value = [{ id: 1, accessLevel: 'viewer' }, { id: 2 }]
    const { canCreateCollection, canCreateCollectionIn } = useCollectionPermissions()
    expect([canCreateCollection.value, canCreateCollectionIn(1), canCreateCollectionIn(2)]).toEqual([false, false, false])
  })

  it.each<AccessLevel>(['editor', 'owner'])('allows the libraries where the person is %s', (accessLevel) => {
    libraries.value = [
      { id: 1, accessLevel: 'viewer' },
      { id: 2, accessLevel },
    ]
    const { canCreateCollection, canCreateCollectionIn } = useCollectionPermissions()
    expect([canCreateCollection.value, canCreateCollectionIn(1), canCreateCollectionIn(2)]).toEqual([true, false, true])
  })

  it('allows a superuser everywhere', () => {
    isSuperuser.value = true
    const { canCreateCollection, canCreateCollectionIn } = useCollectionPermissions()
    expect([canCreateCollection.value, canCreateCollectionIn(1)]).toEqual([true, true])
  })
})
