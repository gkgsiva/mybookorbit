import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { i18n } from '@/i18n'
import type { AuthorDetail, Collection, MetadataCandidate, SeriesBooksPage } from '@bookorbit/types'
import ProviderBookSheet from '../ProviderBookSheet.vue'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
  search: vi.fn<(params: unknown) => Promise<void>>(),
  fetchAuthor: vi.fn<(id: number) => Promise<Pick<AuthorDetail, 'name'>>>(),
  fetchSeriesBooks: vi.fn<(id: number) => Promise<{ seriesInfo: Pick<SeriesBooksPage['seriesInfo'], 'name'> }>>(),
  results: [] as MetadataCandidate[],
  providers: [] as Array<{ key: string; label: string }>,
  interrupted: [] as Array<{ provider: string }>,
}))

vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('@/features/author/api/author', () => ({ fetchAuthor: mocks.fetchAuthor }))
vi.mock('@/features/series/api/series', () => ({ fetchSeriesBooks: mocks.fetchSeriesBooks }))
vi.mock('@/composables/useVirtualKeyboard', () => ({ useVirtualKeyboard: () => ({ keyboardHeight: ref(0) }) }))
vi.mock('@/features/book/composables/useMetadataSearch', () => ({
  useMetadataSearch: () => ({
    filteredResults: ref(mocks.results),
    providers: ref(mocks.providers),
    interruptedProviders: ref(mocks.interrupted),
    isStreaming: ref(false),
    hasSearched: ref(true),
    loadProviders: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    search: mocks.search,
    cancel: vi.fn<() => void>(),
  }),
}))

const slotStub = { template: '<div><slot /></div>' }
const stubs = {
  Sheet: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
  SheetContent: slotStub,
  SheetHeader: slotStub,
  SheetTitle: slotStub,
  SheetDescription: slotStub,
}

const candidate: MetadataCandidate = {
  provider: 'goodreads',
  providerId: '11',
  title: 'The Fifth Season',
  authors: ['N.K. Jemisin'],
  seriesName: 'The Broken Earth',
  seriesIndex: '1',
  isbn13: '9780316229296',
}

function makeCollection(overrides: Partial<Collection>): Collection {
  return { id: 9, name: 'Shelf', libraryId: 5, type: 'custom', authorId: null, seriesId: null, ...overrides } as Collection
}

async function mountAndSearch(collection?: Collection, query = 'Fifth Season') {
  const wrapper = mount(ProviderBookSheet, {
    props: { open: true, libraryId: 5, targetName: 'Fantasy', collection },
    global: { plugins: [i18n], stubs },
  })
  await flushPromises()
  await wrapper.find('input').setValue(query)
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  return wrapper
}

function requestBody(call = 0): Record<string, unknown> {
  return JSON.parse(String(mocks.api.mock.calls[call]![1]!.body)) as Record<string, unknown>
}

const json = (body: unknown, status = 201) => new Response(JSON.stringify(body), { status })

describe('ProviderBookSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.results.splice(0, Infinity, candidate)
    mocks.providers.splice(0, Infinity, { key: 'goodreads', label: 'Goodreads' })
    mocks.interrupted.splice(0)
    mocks.search.mockResolvedValue(undefined)
    mocks.fetchAuthor.mockResolvedValue({ name: 'N. K. Jemisin' })
    mocks.fetchSeriesBooks.mockResolvedValue({ seriesInfo: { name: 'the broken earth' } })
  })

  it('adds a result to a library and tells the page once the sheet closes', async () => {
    mocks.api.mockResolvedValue(json({ bookId: 1, outcome: 'added' }))
    const wrapper = await mountAndSearch()

    await wrapper.find('li button').trigger('click')
    await flushPromises()

    expect(mocks.api.mock.calls[0]![0]).toBe('/api/v1/books/metadata-only')
    expect(requestBody()).toMatchObject({
      libraryId: 5,
      title: 'The Fifth Season',
      authors: ['N.K. Jemisin'],
      series: { name: 'The Broken Earth', position: '1' },
      isbns: ['9780316229296'],
      providerIdentifiers: { goodreads: '11' },
    })
    expect(wrapper.find('li button').text()).toBe('Added')
    expect(wrapper.find('li button').attributes('disabled')).toBeDefined()
    expect(wrapper.emitted('added')).toBeUndefined()
    await wrapper.setProps({ open: false })
    expect(wrapper.emitted('added')).toHaveLength(1)
  })

  it('lets the reader confirm a book that only looks like one already there', async () => {
    mocks.api
      .mockResolvedValueOnce(json({ errorCode: 'AMBIGUOUS_METADATA_ONLY_BOOK' }, 409))
      .mockResolvedValueOnce(json({ bookId: 2, outcome: 'added' }))
    const wrapper = await mountAndSearch()

    await wrapper.find('li button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('A similar book is already in this library.')
    expect(wrapper.find('li button').text()).toBe('Add anyway')

    await wrapper.find('li button').trigger('click')
    await flushPromises()
    expect(requestBody(0)).not.toHaveProperty('confirmAmbiguous')
    expect(requestBody(1)).toHaveProperty('confirmAmbiguous', true)
    expect(wrapper.find('li button').text()).toBe('Added')
  })

  it.each([
    ['author', { type: 'author', authorId: 3 }, { authorId: 3 }],
    ['series', { type: 'series', seriesId: 4 }, { seriesId: 4 }],
  ] as const)('adds a differently spelled match to the collection of an %s', async (_type, overrides, source) => {
    mocks.api.mockResolvedValue(json({ added: 1, reused: 0, alreadyInCollection: 0, failed: 0, ambiguous: 0 }))
    const wrapper = await mountAndSearch(makeCollection(overrides))

    await wrapper.find('li button').trigger('click')
    await flushPromises()

    expect(mocks.api.mock.calls[0]![0]).toBe('/api/v1/collections/9/discover-books')
    expect(requestBody()).toMatchObject({ libraryId: 5, ...source, items: [{ title: 'The Fifth Season' }] })
    expect(wrapper.find('li button').text()).toBe('Added')
  })

  it('says why a result cannot join an author collection', async () => {
    mocks.results.splice(0, Infinity, { ...candidate, authors: ['Someone Else'] })
    const wrapper = await mountAndSearch(makeCollection({ type: 'author', authorId: 3 }))

    expect(wrapper.text()).toContain('Not by N. K. Jemisin')
    expect(wrapper.find('li button').attributes('disabled')).toBeDefined()
  })

  it('does not claim nothing was found when a provider did not answer', async () => {
    mocks.results.splice(0)
    mocks.interrupted.push({ provider: 'goodreads' })
    const wrapper = await mountAndSearch()

    expect(wrapper.text()).toContain('No answer from Goodreads.')
    expect(wrapper.text()).not.toContain('No provider found a match')
  })

  it('searches by ISBN when one is typed', async () => {
    await mountAndSearch(undefined, '978-0-316-22929-6')
    expect(mocks.search).toHaveBeenCalledWith(expect.objectContaining({ isbn: '9780316229296' }))
  })

  it.each([
    ['The Fifth Season', { title: 'The Fifth Season', author: 'N. K. Jemisin' }],
    ['nk jemisin', { author: 'N. K. Jemisin' }],
  ])('limits the search for "%s" to the author of the collection', async (query, terms) => {
    await mountAndSearch(makeCollection({ type: 'author', authorId: 3 }), query)
    expect(mocks.search).toHaveBeenCalledWith({ ...terms, resultsPerProvider: 20 })
  })

  it('reports a failure and allows another try', async () => {
    mocks.api.mockRejectedValue(new Error('offline'))
    const wrapper = await mountAndSearch()
    await wrapper.find('li button').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Could not add this book.')
    expect(wrapper.find('li button').attributes('disabled')).toBeUndefined()
  })
})
