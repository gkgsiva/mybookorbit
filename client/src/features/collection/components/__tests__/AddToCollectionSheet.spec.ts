import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookCard, BookSelectionPayload, Collection, MetadataCandidate } from '@bookorbit/types'
import AddToCollectionSheet from '../AddToCollectionSheet.vue'

const {
  toastSuccess,
  toastError,
  fetchCollectionsWithMembershipMock,
  createCollectionMock,
  addBooksToCollectionMock,
  removeBooksFromCollectionMock,
  loadMetadataProvidersMock,
  apiMock,
  metadataSearchResults,
} = vi.hoisted(() => ({
  toastSuccess: vi.fn<(message: string) => void>(),
  toastError: vi.fn<(message: string) => void>(),
  fetchCollectionsWithMembershipMock: vi.fn<(selectionPayload: BookSelectionPayload) => Promise<Collection[]>>(),
  createCollectionMock: vi.fn<(name: string, icon: string) => Promise<Collection>>(),
  addBooksToCollectionMock: vi.fn<(collectionId: number, selectionPayload: BookSelectionPayload) => Promise<Collection>>(),
  removeBooksFromCollectionMock: vi.fn<(collectionId: number, selectionPayload: BookSelectionPayload) => Promise<Collection>>(),
  loadMetadataProvidersMock: vi.fn<() => Promise<void>>(),
  apiMock: vi.fn<(url: string, options?: RequestInit) => Promise<Response>>(),
  metadataSearchResults: { value: [] as MetadataCandidate[] },
}))

vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ isSuperuser: { value: true } }) }))
vi.mock('vue-sonner', () => ({
  toast: {
    success: toastSuccess,
    error: toastError,
  },
}))

vi.mock('@/lib/api', () => ({
  api: apiMock,
}))

vi.mock('@/features/collection/composables/useCollections', () => ({
  useCollections: () => ({
    fetchCollectionsWithMembership: fetchCollectionsWithMembershipMock,
    createCollection: createCollectionMock,
    addBooksToCollection: addBooksToCollectionMock,
    removeBooksFromCollection: removeBooksFromCollectionMock,
  }),
}))

vi.mock('@/composables/useVirtualKeyboard', () => ({
  useVirtualKeyboard: () => ({
    keyboardHeight: { value: 0 },
  }),
}))

vi.mock('@/features/library/composables/useLibraries', () => ({
  useLibraries: () => ({
    libraries: { value: [{ id: 5, name: 'Fantasy' }] },
    fetchLibraries: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/features/book/composables/useMetadataSearch', () => ({
  useMetadataSearch: () => ({
    results: metadataSearchResults,
    isStreaming: { value: false },
    loadProviders: loadMetadataProvidersMock,
    search: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  }),
}))

function makeCollection(overrides: Partial<Collection> = {}): Collection {
  return {
    id: 10,
    userId: 1,
    name: 'Favorites',
    icon: 'FolderOpen',
    description: null,
    isPublic: false,
    coverAspectRatio: '2/3',
    isOwner: true,
    syncToKobo: false,
    displayOrder: 0,
    bookCount: 3,
    libraryId: 5,
    type: 'custom',
    authorId: null,
    seriesId: null,
    legacyAssignmentRequired: false,
    followingEnabled: false,
    autoAddEnabled: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const globalStubs = {
  stubs: {
    Sheet: { template: '<div><slot /></div>' },
    SheetContent: { template: '<div><slot /></div>' },
    SheetHeader: { template: '<div><slot /></div>' },
    SheetTitle: { template: '<div><slot /></div>' },
    SheetDescription: { template: '<div><slot /></div>' },
    Button: {
      props: ['disabled', 'variant', 'size'],
      emits: ['click'],
      template: '<button :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>',
    },
    Input: {
      props: ['modelValue', 'placeholder'],
      emits: ['update:modelValue', 'keydown'],
      template:
        '<input :value="modelValue" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" @keydown="$emit(\'keydown\', $event)" />',
    },
    IconPicker: {
      emits: ['update:modelValue'],
      template: '<button data-testid="icon-picker" @click="$emit(\'update:modelValue\', \'FolderOpen\')">Pick icon</button>',
    },
  },
}

function mountSheet(
  props: {
    open?: boolean
    selectionPayload?: BookSelectionPayload
    selectedCount?: number
    initialLibraryId?: number
    initialCollectionId?: number
  } = {},
) {
  return mount(AddToCollectionSheet, {
    props: {
      open: props.open ?? true,
      selectionPayload: props.selectionPayload ?? { bookIds: [1] },
      selectedCount: props.selectedCount,
      initialLibraryId: props.initialLibraryId,
      initialCollectionId: props.initialCollectionId,
    },
    global: globalStubs,
  })
}

function findButtonByText(wrapper: ReturnType<typeof mountSheet>, text: string) {
  const button = wrapper.findAll('button').find((candidate) => candidate.text().includes(text))
  expect(button).toBeDefined()
  return button!
}

function makeBook(id: number, overrides: Partial<BookCard> = {}): BookCard {
  return {
    id,
    libraryId: 5,
    status: 'present',
    coverAspectRatio: '2/3',
    title: `Book ${id}`,
    authors: ['Jane Author'],
    seriesId: null,
    seriesName: null,
    seriesIndex: null,
    files: [],
    publishedDate: null,
    publishedYear: 2000 + id,
    language: 'en',
    genres: [],
    rating: null,
    readingProgress: null,
    readStatus: null,
    addedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: null,
    coverVersion: '',
    metadataScore: null,
    hasCover: false,
    hasMetadataLocks: false,
    lockedFields: [],
    subtitle: null,
    publisher: null,
    pageCount: null,
    isbn13: null,
    narrators: [],
    tags: [],
    customMetadata: [],
    ...overrides,
  }
}

describe('AddToCollectionSheet', () => {
  beforeEach(() => {
    toastSuccess.mockReset()
    toastError.mockReset()
    fetchCollectionsWithMembershipMock.mockReset()
    createCollectionMock.mockReset()
    addBooksToCollectionMock.mockReset()
    removeBooksFromCollectionMock.mockReset()
    loadMetadataProvidersMock.mockReset()
    apiMock.mockReset()
    metadataSearchResults.value = []
  })

  it('loads membership rows when opened', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection({ id: 1, name: 'Read soon', memberCount: 0 })])

    const wrapper = mountSheet()
    await flushPromises()

    expect(fetchCollectionsWithMembershipMock).toHaveBeenCalledWith({ bookIds: [1] })
    expect(wrapper.text()).toContain('Read soon')
  })

  it('preselects the collection source and library when opened from an author or series collection', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection({ id: 22, name: 'The Expanse', type: 'series', seriesId: 7 })])
    apiMock.mockResolvedValue(new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 }))

    const wrapper = mountSheet({ initialLibraryId: 5, initialCollectionId: 22, selectionPayload: { bookIds: [] } })
    await flushPromises()
    await findButtonByText(wrapper, 'Search').trigger('click')
    await flushPromises()

    expect(apiMock).toHaveBeenCalledWith('/api/v1/series?libraryId=5&q=The%20Expanse&page=0&size=20')
  })

  it('shows an error toast when collection loading fails', async () => {
    fetchCollectionsWithMembershipMock.mockRejectedValue(new Error('network error'))

    mountSheet()
    await flushPromises()

    expect(toastError).toHaveBeenCalledWith('Failed to load collections')
  })

  it('adds books when clicking a non-member collection and emits done on close', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection({ id: 2, name: 'Queue', memberCount: 0, bookCount: 6, workCount: 4 })])
    addBooksToCollectionMock.mockResolvedValue(makeCollection({ id: 2, name: 'Queue' }))

    const wrapper = mountSheet()
    await flushPromises()

    await findButtonByText(wrapper, 'Queue').trigger('click')
    await flushPromises()

    expect(addBooksToCollectionMock).toHaveBeenCalledWith(2, { bookIds: [1] })
    expect(removeBooksFromCollectionMock).not.toHaveBeenCalled()
    expect(toastSuccess).toHaveBeenCalledWith('Added one book to "Queue"')

    await findButtonByText(wrapper, 'Done').trigger('click')

    expect(wrapper.emitted('done')).toHaveLength(1)
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('removes books when clicking a full-membership collection and emits done on close', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection({ id: 3, name: 'Finished', memberCount: 1, bookCount: 8 })])
    removeBooksFromCollectionMock.mockResolvedValue(makeCollection({ id: 3, name: 'Finished' }))

    const wrapper = mountSheet()
    await flushPromises()

    await findButtonByText(wrapper, 'Finished').trigger('click')
    await flushPromises()

    expect(removeBooksFromCollectionMock).toHaveBeenCalledWith(3, { bookIds: [1] })
    expect(addBooksToCollectionMock).not.toHaveBeenCalled()
    expect(toastSuccess).toHaveBeenCalledWith('Removed one book from "Finished"')

    await findButtonByText(wrapper, 'Done').trigger('click')

    expect(wrapper.emitted('done')).toHaveLength(1)
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('does not emit done when removal fails', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection({ id: 4, name: 'Kobo', memberCount: 1 })])
    removeBooksFromCollectionMock.mockRejectedValue(new Error('delete failed'))

    const wrapper = mountSheet()
    await flushPromises()

    await findButtonByText(wrapper, 'Kobo').trigger('click')
    await flushPromises()

    expect(toastError).toHaveBeenCalledWith('Failed to remove from collection')

    await findButtonByText(wrapper, 'Done').trigger('click')

    expect(wrapper.emitted('done')).toBeUndefined()
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('creates a collection and adds selected books', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([])
    createCollectionMock.mockResolvedValue(makeCollection({ id: 12, name: 'New Shelf', bookCount: 0 }))
    addBooksToCollectionMock.mockResolvedValue(makeCollection({ id: 12, name: 'New Shelf', bookCount: 1 }))

    const wrapper = mountSheet({ selectionPayload: { query: { libraryId: 5 } } })
    await flushPromises()

    const input = wrapper.get('[data-testid="new-collection-name"]')
    await input.setValue('New Shelf')
    await wrapper.get('[data-testid="icon-picker"]').trigger('click')

    await findButtonByText(wrapper, 'Create').trigger('click')
    await flushPromises()

    expect(createCollectionMock).toHaveBeenCalledWith('New Shelf', 'FolderOpen', undefined, undefined, 5, 'custom')
    expect(addBooksToCollectionMock).toHaveBeenCalledWith(12, { query: { libraryId: 5 } })

    await findButtonByText(wrapper, 'Done').trigger('click')
    expect(wrapper.emitted('done')).toHaveLength(1)
  })

  it('uses query-scoped payloads and selectedCount for all-matching selections', async () => {
    const selectionPayload: BookSelectionPayload = { query: { libraryId: 5, q: 'dune', sort: [{ field: 'title', dir: 'asc' }] } }
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection({ id: 20, name: 'All Dune', memberCount: 100, bookCount: 500 })])
    addBooksToCollectionMock.mockResolvedValue(makeCollection({ id: 20, name: 'All Dune', bookCount: 1833 }))

    const wrapper = mountSheet({ selectionPayload, selectedCount: 1833 })
    await flushPromises()

    expect(fetchCollectionsWithMembershipMock).toHaveBeenCalledWith(selectionPayload)
    expect(wrapper.text()).toContain('1,833 books selected')
    expect(wrapper.text()).toContain('100 of 1833 in this collection')

    await findButtonByText(wrapper, 'All Dune').trigger('click')
    await flushPromises()

    expect(addBooksToCollectionMock).toHaveBeenCalledWith(20, selectionPayload)
    expect(toastSuccess).toHaveBeenCalledWith('Added 1,733 new books to "All Dune" (100 already there)')
  })

  it('does not emit done when no membership changes occurred', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection({ id: 14, name: 'No-op', memberCount: 0 })])

    const wrapper = mountSheet()
    await flushPromises()

    await findButtonByText(wrapper, 'Done').trigger('click')

    expect(wrapper.emitted('done')).toBeUndefined()
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('lets a reader select individual author books and preserves series and standalone metadata', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection()])
    apiMock.mockImplementation(async (url) => {
      if (url.startsWith('/api/v1/authors?')) {
        return new Response(JSON.stringify({ items: [{ id: 7, name: 'Jane Author', bookCount: 2 }], total: 1 }), { status: 200 })
      }
      if (url.startsWith('/api/v1/authors/7/books?')) {
        return new Response(
          JSON.stringify({
            total: 2,
            items: [makeBook(31, { seriesName: 'North', seriesIndex: '1' }), makeBook(32, { seriesName: null })],
          }),
          { status: 200 },
        )
      }
      if (url === '/api/v1/collections/10/discover-books') {
        return new Response(JSON.stringify({ selected: 1, reused: 1, alreadyInCollection: 0 }), { status: 200 })
      }
      throw new Error(`Unexpected API request: ${url}`)
    })

    const wrapper = mountSheet({ selectionPayload: { query: { libraryId: 5 } } })
    await flushPromises()
    await findButtonByText(wrapper, 'Author').trigger('click')
    await wrapper.find('input[placeholder="Search metadata"]').setValue('Jane')
    await findButtonByText(wrapper, 'Search').trigger('click')
    await flushPromises()
    expect(apiMock).toHaveBeenCalled()
    await findButtonByText(wrapper, 'Jane Author').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('North')
    expect(wrapper.text()).toContain('Series position: 1')
    expect(wrapper.text()).toContain('Book 32')
    const checkboxes = wrapper.findAll('input[type="checkbox"]')
    await checkboxes[0]!.setValue(true)
    await findButtonByText(wrapper, 'Add One Selected Book').trigger('click')
    await flushPromises()

    expect(apiMock).toHaveBeenCalledWith(
      '/api/v1/collections/10/discover-books',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ libraryId: 5, authorId: 7, bookIds: [31] }),
      }),
    )
    expect(wrapper.text()).toContain('North')
  })

  it('selects and adds every paginated discovered book in bounded batches', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection()])
    const allBooks = Array.from({ length: 101 }, (_, index) => makeBook(index + 1))
    apiMock.mockImplementation(async (url, options) => {
      if (url.startsWith('/api/v1/series?')) {
        return new Response(JSON.stringify({ items: [{ id: 8, name: 'Long Series', bookCount: 101 }], total: 1 }), { status: 200 })
      }
      if (url.startsWith('/api/v1/series/8/books?')) {
        const page = Number(new URLSearchParams(url.split('?')[1]).get('page') ?? 0)
        const items = allBooks.slice(page * 100, (page + 1) * 100)
        return new Response(JSON.stringify({ total: 101, items }), { status: 200 })
      }
      if (url === '/api/v1/collections/10/discover-books' && options?.method === 'POST') {
        return new Response(JSON.stringify({ selected: 100, reused: 100, alreadyInCollection: 0 }), { status: 200 })
      }
      throw new Error(`Unexpected API request: ${url}`)
    })

    const wrapper = mountSheet({ selectionPayload: { query: { libraryId: 5 } } })
    await flushPromises()
    await findButtonByText(wrapper, 'Series').trigger('click')
    await wrapper.find('input[placeholder="Search metadata"]').setValue('Long Series')
    await findButtonByText(wrapper, 'Search').trigger('click')
    await flushPromises()
    await findButtonByText(wrapper, 'Long Series').trigger('click')
    await flushPromises()
    await findButtonByText(wrapper, 'Select All 101 Discovered').trigger('click')
    expect(wrapper.text()).toContain('101 books selected')
    await findButtonByText(wrapper, 'Add 101 Selected Books').trigger('click')
    await flushPromises()

    const adds = apiMock.mock.calls.filter(([url, options]) => url === '/api/v1/collections/10/discover-books' && options?.method === 'POST')
    expect(adds).toHaveLength(2)
    expect(JSON.parse(String(adds[0]?.[1]?.body)).bookIds).toHaveLength(100)
    expect(JSON.parse(String(adds[1]?.[1]?.body)).bookIds).toHaveLength(1)
    expect(wrapper.text()).toContain('Processed 101 of 101')
  })

  it('retries failed discovery batches with the same book IDs', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection()])
    const bookIds = [51, 52]
    let addAttempts = 0
    apiMock.mockImplementation(async (url, options) => {
      if (url.startsWith('/api/v1/series?')) {
        return new Response(JSON.stringify({ items: [{ id: 8, name: 'Retry Series', bookCount: 2 }], total: 1 }), { status: 200 })
      }
      if (url.startsWith('/api/v1/series/8/books?')) {
        return new Response(JSON.stringify({ total: 2, items: bookIds.map((id) => makeBook(id)) }), { status: 200 })
      }
      if (url === '/api/v1/collections/10/discover-books' && options?.method === 'POST') {
        addAttempts += 1
        if (addAttempts === 1) return new Response('temporary failure', { status: 503 })
        return new Response(JSON.stringify({ selected: 2, added: 0, reused: 2, alreadyInCollection: 0, skipped: 0, ambiguous: 0 }), {
          status: 201,
        })
      }
      throw new Error(`Unexpected API request: ${url}`)
    })

    const wrapper = mountSheet({ selectionPayload: { query: { libraryId: 5 } } })
    await flushPromises()
    await findButtonByText(wrapper, 'Series').trigger('click')
    await wrapper.find('input[placeholder="Search metadata"]').setValue('Retry Series')
    await findButtonByText(wrapper, 'Search').trigger('click')
    await flushPromises()
    await findButtonByText(wrapper, 'Retry Series').trigger('click')
    await flushPromises()
    await findButtonByText(wrapper, 'Select All 2 Discovered').trigger('click')
    await findButtonByText(wrapper, 'Add 2 Selected Books').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Failed: 2')
    await findButtonByText(wrapper, 'Retry 2 Failed').trigger('click')
    await flushPromises()

    const addCalls = apiMock.mock.calls.filter(([url, options]) => url === '/api/v1/collections/10/discover-books' && options?.method === 'POST')
    expect(addCalls).toHaveLength(2)
    expect(addCalls.map(([, options]) => JSON.parse(String(options?.body)).bookIds)).toEqual([bookIds, bookIds])
    expect(wrapper.text()).toContain('Processed 2 of 2')
    expect(wrapper.emitted('done')).toHaveLength(1)
  })

  it('shows a clear discovery failure instead of claiming provider results are complete', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection()])
    apiMock.mockResolvedValue(new Response('unavailable', { status: 503 }))

    const wrapper = mountSheet({ selectionPayload: { query: { libraryId: 5 } } })
    await flushPromises()
    await findButtonByText(wrapper, 'Author').trigger('click')
    await wrapper.find('input[placeholder="Search metadata"]').setValue('Unavailable')
    await findButtonByText(wrapper, 'Search').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Failed to load discovery preview')
  })

  it('surfaces ambiguous identity matches instead of reporting a successful add', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection()])
    metadataSearchResults.value = [{ provider: 'google', providerId: 'fixture-1', title: 'Book', authors: ['Jane Author'] }]
    apiMock.mockImplementation(async (url, options) => {
      if (url.startsWith('/api/v1/books/search')) return new Response('[]', { status: 200 })
      if (url === '/api/v1/collections/10/discover-books' && options?.method === 'POST') {
        return new Response(JSON.stringify({ ambiguous: 1, failed: 0 }), { status: 201 })
      }
      throw new Error(`Unexpected API request: ${url}`)
    })

    const wrapper = mountSheet({ selectionPayload: { query: { libraryId: 5 } } })
    await flushPromises()
    await wrapper.find('input[placeholder="Search metadata"]').setValue('Book')
    await findButtonByText(wrapper, 'Search').trigger('click')
    await flushPromises()
    await findButtonByText(wrapper, 'Add Individual Book').trigger('click')
    await flushPromises()

    expect(toastError).toHaveBeenCalledWith('Requiring review: one')
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(wrapper.emitted('done')).toBeUndefined()
  })

  it('adds a provider result to an author collection only when the book is by that author', async () => {
    fetchCollectionsWithMembershipMock.mockResolvedValue([makeCollection({ type: 'author', authorId: 12 })])
    metadataSearchResults.value = [
      { provider: 'google', providerId: 'mine', title: 'Mine', authors: ['J.K. Rowling'] },
      { provider: 'google', providerId: 'other', title: 'Other', authors: ['Jane Author'] },
    ]
    apiMock.mockImplementation(async (url, options) => {
      if (url.startsWith('/api/v1/books/search')) return new Response('[]', { status: 200 })
      if (url === '/api/v1/authors/12') return new Response(JSON.stringify({ id: 12, name: 'J. K. Rowling' }), { status: 200 })
      if (url === '/api/v1/collections/10/discover-books' && options?.method === 'POST') {
        return new Response(JSON.stringify({ added: 1, ambiguous: 0, failed: 0 }), { status: 201 })
      }
      throw new Error(`Unexpected API request: ${url}`)
    })

    const wrapper = mountSheet({ selectionPayload: { query: { libraryId: 5 } } })
    await flushPromises()
    await wrapper.find('input[placeholder="Search metadata"]').setValue('Rowling')
    await findButtonByText(wrapper, 'Search').trigger('click')
    await flushPromises()

    const addButtons = wrapper.findAll('button').filter((button) => button.text() === 'Add Individual Book')
    expect(addButtons.map((button) => button.attributes('disabled') !== undefined)).toEqual([false, true])
    expect(wrapper.text()).toContain('Not by J. K. Rowling')
    await addButtons[0]!.trigger('click')
    await flushPromises()

    const call = apiMock.mock.calls.find(([url]) => url === '/api/v1/collections/10/discover-books')
    expect(JSON.parse(String(call![1]!.body))).toMatchObject({ libraryId: 5, authorId: 12, items: [{ title: 'Mine' }] })
    expect(wrapper.emitted('done')).toHaveLength(1)
  })
})
