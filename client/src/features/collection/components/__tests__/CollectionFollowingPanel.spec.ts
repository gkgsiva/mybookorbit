import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Collection } from '@bookorbit/types'
import CollectionFollowingPanel from '../CollectionFollowingPanel.vue'

const mockState = vi.hoisted(() => ({
  updateCollectionFollowing: vi.fn<(...args: unknown[]) => Promise<void>>(),
  checkCollectionDiscoveries: vi.fn<(id: number) => Promise<void>>(),
  fetchCollectionDiscoveries: vi.fn<(...args: unknown[]) => Promise<{ items: []; total: number; limit: number; offset: number }>>(),
  processCollectionDiscoveries: vi.fn<(...args: unknown[]) => Promise<void>>(),
  refreshCollections: vi.fn<() => Promise<void>>(),
}))

vi.mock('@/features/collection/composables/useCollections', () => ({
  useCollections: () => mockState,
}))

function makeCollection(overrides: Partial<Collection> = {}): Collection {
  return {
    id: 4,
    userId: 7,
    name: 'Books by Ada',
    icon: 'BookOpen',
    description: null,
    isPublic: false,
    coverAspectRatio: '2/3',
    isOwner: true,
    syncToKobo: false,
    displayOrder: 0,
    bookCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    libraryId: 1,
    type: 'author',
    authorId: 8,
    seriesId: null,
    legacyAssignmentRequired: false,
    followingEnabled: false,
    autoAddEnabled: false,
    ...overrides,
  }
}

describe('CollectionFollowingPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.updateCollectionFollowing.mockResolvedValue(undefined)
    mockState.checkCollectionDiscoveries.mockResolvedValue(undefined)
    mockState.fetchCollectionDiscoveries.mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 })
    mockState.processCollectionDiscoveries.mockResolvedValue(undefined)
    mockState.refreshCollections.mockResolvedValue(undefined)
  })

  it('updates following preferences and checks for new books', async () => {
    const wrapper = mount(CollectionFollowingPanel, { props: { collection: makeCollection() } })
    await flushPromises()

    const [followButton, autoAddButton, checkButton] = wrapper.findAll('button')
    await followButton.trigger('click')
    await autoAddButton.trigger('click')
    await checkButton.trigger('click')
    await flushPromises()

    expect(mockState.updateCollectionFollowing).toHaveBeenNthCalledWith(1, 4, { followingEnabled: true })
    expect(mockState.updateCollectionFollowing).toHaveBeenNthCalledWith(2, 4, { autoAddEnabled: true })
    expect(mockState.checkCollectionDiscoveries).toHaveBeenCalledWith(4)
    expect(mockState.refreshCollections).toHaveBeenCalled()
  })
})
