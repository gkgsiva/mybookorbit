import { config, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { Collection } from '@bookorbit/types'
import LibraryCollectionsPanel from '../LibraryCollectionsPanel.vue'

config.global.stubs = { ...config.global.stubs, RouterLink: RouterLinkStub }

const mockState = vi.hoisted(() => ({
  collections: null as { value: Collection[] } | null,
  loading: null as { value: boolean } | null,
  error: null as { value: string | null } | null,
  fetchCollections: vi.fn<() => Promise<void>>(),
}))

vi.mock('@/features/collection/composables/useCollections', () => ({
  useCollections: () => ({
    collections: mockState.collections,
    loading: mockState.loading,
    error: mockState.error,
    fetchCollections: mockState.fetchCollections,
  }),
}))

function makeCollection(overrides: Partial<Collection> = {}): Collection {
  return {
    id: 1,
    userId: 7,
    name: 'Favorites',
    icon: 'FolderOpen',
    description: null,
    isPublic: false,
    coverAspectRatio: '2/3',
    isOwner: true,
    syncToKobo: false,
    displayOrder: 0,
    bookCount: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    libraryId: 3,
    type: 'custom',
    authorId: null,
    seriesId: null,
    legacyAssignmentRequired: false,
    followingEnabled: false,
    autoAddEnabled: false,
    ...overrides,
  }
}

function mountPanel(canCreate = true) {
  return mount(LibraryCollectionsPanel, {
    props: { libraryId: 3, canCreate },
    global: {
      stubs: {
        AppIcon: true,
        CreateCollectionDialog: { props: ['open', 'initialLibraryId'], template: '<div />' },
      },
    },
  })
}

describe('LibraryCollectionsPanel', () => {
  beforeEach(() => {
    mockState.collections = ref([
      makeCollection({ id: 1, name: 'Favorites', type: 'custom' }),
      makeCollection({
        id: 2,
        name: 'Le Guin',
        type: 'author',
        authorId: 18,
        followingEnabled: true,
        booksWithFiles: 1,
        metadataOnlyBooks: 1,
        missingPhysicalFileBooks: 0,
        pendingDiscoveryCount: 2,
      }),
      makeCollection({ id: 3, name: 'Earthsea', type: 'series', seriesId: 22 }),
      makeCollection({ id: 4, name: 'Other library', libraryId: 5 }),
    ])
    mockState.loading = ref(false)
    mockState.error = ref<string | null>(null)
    mockState.fetchCollections.mockReset().mockResolvedValue(undefined)
  })

  it("lists only this library's collections with type and count details", () => {
    const wrapper = mountPanel()

    expect(wrapper.findAll('a')).toHaveLength(3)
    expect(wrapper.text()).toContain('Custom')
    expect(wrapper.text()).toContain('Author')
    expect(wrapper.text()).toContain('Series')
    expect(wrapper.text()).toContain('2 books')
    expect(wrapper.text()).toContain('1 with files')
    expect(wrapper.text()).toContain('1 without files')
    expect(wrapper.text()).toContain('1 metadata-only')
    expect(wrapper.text()).toContain('2 need review')
    expect(wrapper.text()).not.toContain('Other library')
    expect(wrapper.text()).toContain('Following')
  })

  it('hides collection creation when the user cannot edit the library', () => {
    const wrapper = mountPanel(false)

    expect(wrapper.text()).not.toContain('Create collection')
  })
})
