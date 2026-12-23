import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Collection } from '@bookorbit/types'
import CollectionSourceOverview from '../CollectionSourceOverview.vue'

const fetchAuthor = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
const fetchSeriesBooks = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
vi.mock('@/features/author/api/author', () => ({ fetchAuthor }))
vi.mock('@/features/series/api/series', () => ({ fetchSeriesBooks }))

function collection(overrides: Partial<Collection> = {}): Collection {
  return {
    id: 8,
    userId: 1,
    name: 'The Way of Kings',
    icon: null,
    description: null,
    isPublic: false,
    isOwner: true,
    coverAspectRatio: '2/3',
    syncToKobo: false,
    displayOrder: 0,
    bookCount: 6,
    booksWithFiles: 4,
    metadataOnlyBooks: 1,
    missingPhysicalFileBooks: 1,
    pendingDiscoveryCount: 2,
    createdAt: '',
    updatedAt: '',
    libraryId: 3,
    type: 'series',
    authorId: null,
    seriesId: 14,
    legacyAssignmentRequired: false,
    followingEnabled: false,
    autoAddEnabled: false,
    ...overrides,
  }
}

describe('CollectionSourceOverview', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    fetchSeriesBooks.mockResolvedValue({
      seriesInfo: { id: 14, name: 'The Way of Kings', authors: ['Brandon Sanderson'] },
    })
    fetchAuthor.mockResolvedValue({
      id: 17,
      name: 'Brandon Sanderson',
      sortName: null,
      description: 'Fantasy author',
      imageUrl: null,
    })
  })

  it('shows series source details and membership counts without claiming completeness', async () => {
    const wrapper = mount(CollectionSourceOverview, { props: { collection: collection() } })
    await Promise.resolve()

    expect(fetchSeriesBooks).toHaveBeenCalledWith(14, {
      page: 0,
      size: 1,
      sort: 'seriesIndex',
      order: 'asc',
      libraryId: 3,
    })
    expect(wrapper.text()).toContain('Brandon Sanderson')
    expect(wrapper.text()).toContain('Known in this collection')
    expect(wrapper.text()).toContain('6')
    expect(wrapper.text()).toContain('4')
    expect(wrapper.text()).toContain('2')
    expect(wrapper.text()).toContain('Provider results may be incomplete')
  })

  it('shows author metadata in author collections', async () => {
    const wrapper = mount(CollectionSourceOverview, {
      props: { collection: collection({ name: 'Brandon Sanderson', type: 'author', authorId: 17, seriesId: null }) },
    })
    await Promise.resolve()

    expect(fetchAuthor).toHaveBeenCalledWith(17)
    expect(wrapper.text()).toContain('Fantasy author')
  })

  it('lets the user retry a failed source request', async () => {
    fetchAuthor.mockRejectedValueOnce(new Error('Unavailable'))
    const wrapper = mount(CollectionSourceOverview, {
      props: { collection: collection({ name: 'Brandon Sanderson', type: 'author', authorId: 17, seriesId: null }) },
    })
    await Promise.resolve()
    await wrapper.get('button').trigger('click')
    await Promise.resolve()

    expect(fetchAuthor).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Fantasy author')
  })
})
