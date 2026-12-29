import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { MetadataCandidate } from '@bookorbit/types'
import CreateCollectionDialog from '../CreateCollectionDialog.vue'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(),
  push: vi.fn<(to: unknown) => void>(),
}))

vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ isSuperuser: { value: true } }) }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock('@/features/library/composables/useLibraries', () => ({
  useLibraries: () => ({ libraries: ref([{ id: 1, name: 'Fiction' }]), fetchLibraries: vi.fn<() => Promise<void>>() }),
}))
vi.mock('@/composables/useLibraryQueryParam', () => ({ useLibraryQueryParam: () => ref<number | null>(1) }))

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200 })
}

function found(title: string): MetadataCandidate {
  return { provider: 'google', providerId: title, title, authors: ['Brandon Sanderson'] }
}

const libraryBook = {
  id: 7,
  title: 'Elantris',
  authors: ['Brandon Sanderson'],
  seriesName: null,
  seriesIndex: null,
  publishedYear: 2005,
  files: [{ id: 1 }],
  coverVersion: 'v',
}

let knownAuthors: Array<{ id: number; name: string }>
let unresolved: number[][]
let online: MetadataCandidate[]

function requests(path: string): Array<Record<string, unknown>> {
  return mocks.api.mock.calls
    .filter(([url, init]) => url === path && init?.body)
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)
}

function button(wrapper: VueWrapper, text: string) {
  return wrapper.findAll('button').find((candidate) => candidate.text() === text)!
}

async function openBooks(name: string) {
  const wrapper = mount(CreateCollectionDialog, {
    props: { open: true },
    global: { stubs: { Teleport: true, IconPicker: { props: ['modelValue'], template: '<i>{{ modelValue }}</i>' } } },
  })
  await wrapper.find('#create-collection-type').setValue('author')
  await wrapper.find('#create-collection-source').setValue(name)
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  return wrapper
}

function row(wrapper: VueWrapper, title: string) {
  return wrapper.findAll('li').find((item) => item.text().includes(title))!
}

describe('creating an author collection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    knownAuthors = [{ id: 5, name: 'Brandon Sanderson' }]
    unresolved = []
    online = ['Elantris', 'Warbreaker', 'Skyward'].map(found)
    mocks.api.mockImplementation(async (path, init) => {
      if (path.startsWith('/api/v1/authors?')) return json({ items: knownAuthors })
      if (path.startsWith('/api/v1/authors/5/books')) return json({ items: [libraryBook], total: 1 })
      if (path.startsWith('/api/v1/metadata-fetch/providers')) return json([{ key: 'google', label: 'Google Books' }])
      if (path.startsWith('/api/v1/metadata-fetch/stream')) {
        return new Response(online.map((candidate) => `data: ${JSON.stringify(candidate)}\n\n`).join(''))
      }
      if (path === '/api/v1/collections/match-books') {
        const { items } = JSON.parse(String(init?.body)) as { items: Array<{ title: string }> }
        return json(
          items.map(({ title }) => ({
            matches: title === 'Elantris' ? [{ ...libraryBook, bookId: 7, hasFiles: true, reasons: ['title', 'author'], confirmed: false }] : [],
          })),
        )
      }
      if (path === '/api/v1/collections' && init?.method === 'POST') return json({ id: 9, libraryId: 1, type: 'author', authorId: 5, seriesId: null })
      if (path === '/api/v1/collections/9/discover-books') return json({ unresolvedItems: unresolved.shift() ?? [] })
      return json(path === '/api/v1/collections' ? [] : { id: 9 })
    })
  })

  it('starts with the books and their place in the library', async () => {
    const wrapper = await openBooks('brandon sanderson')

    expect(wrapper.findAll('li')).toHaveLength(3)
    expect(row(wrapper, 'Elantris').text()).toContain('In library, has files')
    expect(row(wrapper, 'Warbreaker').text()).toContain('Not in library')
    expect(requests('/api/v1/collections')).toEqual([])

    await button(wrapper, 'In library').trigger('click')
    expect(wrapper.findAll('li')).toHaveLength(1)
  })

  it('ticks a whole series at once', async () => {
    online = [
      { ...found('The Hero of Ages'), seriesName: 'Mistborn', seriesIndex: '3' },
      { ...found('The Final Empire'), seriesName: 'Mistborn', seriesIndex: '1' },
      found('Warbreaker'),
    ]
    const wrapper = await openBooks('Brandon Sanderson')

    expect(wrapper.findAll('ul').map((list) => list.attributes('aria-label'))).toEqual(['Mistborn', 'Standalone books'])
    expect(wrapper.findAll('li')[0]!.text()).toContain('The Final Empire')
    const series = wrapper.find('input[aria-label="Select all books in Mistborn"]')
    await series.setValue(true)
    expect(wrapper.text()).toContain('0 from the library, 2 to add with details only')
    await series.setValue(false)
    expect(wrapper.text()).toContain('0 from the library, 0 to add with details only')
  })

  it('adds the library copy of a chosen book and creates the others', async () => {
    const wrapper = await openBooks('Brandon Sanderson')
    await row(wrapper, 'Elantris').find('input').setValue(true)
    await row(wrapper, 'Warbreaker').find('input').setValue(true)
    expect(wrapper.text()).toContain('1 from the library, 1 to add with details only')
    await button(wrapper, 'Next').trigger('click')
    expect((wrapper.find('#create-collection-name').element as HTMLInputElement).value).toBe('Brandon Sanderson')

    await wrapper.findAll('form').at(-1)!.trigger('submit')
    await flushPromises()

    expect(requests('/api/v1/collections')[0]).toMatchObject({ type: 'author', authorId: 5, libraryId: 1 })
    expect(requests('/api/v1/collections/9/books')).toEqual([{ bookIds: [7] }])
    expect(requests('/api/v1/collections/9/discover-books')).toEqual([
      expect.objectContaining({ authorId: 5, items: [expect.objectContaining({ title: 'Warbreaker', separateBook: true })] }),
    ])
    expect(mocks.push).toHaveBeenCalledWith({ name: 'collection', params: { id: 9 } })
  })

  it('creates an author the library does not have, and keeps failed books for a retry', async () => {
    knownAuthors = []
    unresolved = [[1]]
    const wrapper = await openBooks('brandon sanderson')
    await button(wrapper, 'Not in library').trigger('click')
    await button(wrapper, 'Select all shown').trigger('click')
    await button(wrapper, 'Next').trigger('click')
    await wrapper.findAll('form').at(-1)!.trigger('submit')
    await flushPromises()

    const [created] = requests('/api/v1/collections')
    expect(created).toMatchObject({ sourceName: 'Brandon Sanderson' })
    expect(created).not.toHaveProperty('authorId')
    expect(wrapper.text()).toContain('1 book could not be added')
    expect(mocks.push).not.toHaveBeenCalled()

    await button(wrapper, 'Retry').trigger('click')
    await flushPromises()
    expect(requests('/api/v1/collections/9/discover-books').at(-1)?.items).toHaveLength(1)
    expect(mocks.push).toHaveBeenCalled()
  })
})
