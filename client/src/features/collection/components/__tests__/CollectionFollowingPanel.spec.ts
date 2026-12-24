import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Collection, CollectionDiscovery } from '@bookorbit/types'
import CollectionFollowingPanel from '../CollectionFollowingPanel.vue'

const mockState = vi.hoisted(() => ({
  updateCollectionFollowing: vi.fn<(...args: unknown[]) => Promise<void>>(),
  checkCollectionDiscoveries: vi.fn<(id: number) => Promise<void>>(),
  fetchCollectionDiscoveries:
    vi.fn<(...args: unknown[]) => Promise<{ items: CollectionDiscovery[]; total: number; limit: number; offset: number }>>(),
  processCollectionDiscoveries: vi.fn<(...args: unknown[]) => Promise<{ added: number; pending: number; failed: number }>>(),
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
    mockState.processCollectionDiscoveries.mockResolvedValue({ added: 1, pending: 0, failed: 0 })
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

  it('requires an explicit resolution and submits a separate-book decision', async () => {
    const item: CollectionDiscovery = {
      id: 33,
      collectionId: 4,
      authorId: 8,
      seriesId: null,
      provider: 'audible',
      providerId: 'candidate-33',
      candidate: { provider: 'audible', providerId: 'candidate-33', title: 'The Book', authors: ['Ada'] },
      status: 'pending',
      autoAdded: false,
      discoveredAt: '2026-01-01T00:00:00.000Z',
      addedBookId: null,
      error: null,
      existingBookStatus: 'ambiguous',
      existingBookId: null,
      existingBookIds: [17],
      existingHasFiles: null,
      existingMatchOverflow: false,
      existingBookMatches: [
        {
          bookId: 17,
          title: 'The Book: Revised',
          authors: ['Ada'],
          seriesName: null,
          seriesIndex: null,
          publishedYear: 2020,
          hasFiles: true,
          reasons: ['similar-title', 'author'],
          confirmed: false,
        },
      ],
    }
    mockState.fetchCollectionDiscoveries.mockImplementation(async (_id, status) => ({
      items: status === 'pending' ? [item] : [],
      total: 1,
      limit: 50,
      offset: 0,
    }))
    const wrapper = mount(CollectionFollowingPanel, { props: { collection: makeCollection() } })
    await flushPromises()
    const addButton = wrapper.findAll('article button').find((button) => button.text() === 'Add')!
    await addButton.trigger('click')
    expect(mockState.processCollectionDiscoveries).not.toHaveBeenCalled()
    const select = wrapper.find('select')
    expect(select.text()).toContain('The Book: Revised')
    await select.setValue('0')
    await addButton.trigger('click')
    await flushPromises()
    expect(mockState.processCollectionDiscoveries).toHaveBeenCalledWith(4, 'approve', [33], [{ discoveryId: 33, separateFromBookIds: [17] }])
    expect(mockState.refreshCollections).toHaveBeenCalled()
    await wrapper.find('select').setValue('17')
    await wrapper
      .findAll('article button')
      .find((button) => button.text() === 'Add')!
      .trigger('click')
    await flushPromises()
    expect(mockState.processCollectionDiscoveries).toHaveBeenLastCalledWith(4, 'approve', [33], [{ discoveryId: 33, bookId: 17 }])

    mockState.processCollectionDiscoveries.mockRejectedValueOnce(new Error('request failed'))
    await wrapper
      .findAll('article button')
      .find((button) => button.text() === 'Add')!
      .trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)

    item.status = 'failed'
    mockState.fetchCollectionDiscoveries.mockImplementation(async (_id, status) => ({
      items: status === 'failed' ? [item] : [],
      total: 1,
      limit: 50,
      offset: 0,
    }))
    await wrapper.findAll('button')[2]!.trigger('click')
    await flushPromises()
    expect(wrapper.find('select').exists()).toBe(false)
    await wrapper
      .findAll('article button')
      .find((button) => button.text() === 'Retry')!
      .trigger('click')
    await flushPromises()
    expect(mockState.processCollectionDiscoveries).toHaveBeenLastCalledWith(4, 'retry', [33], undefined)
  })
})
