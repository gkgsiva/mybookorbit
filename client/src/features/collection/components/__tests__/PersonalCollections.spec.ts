import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { COLLECTION_ERROR_CODES, type Collection } from '@bookorbit/types'
import AddBooksToCollectionDialog from '../AddBooksToCollectionDialog.vue'
import AddToCollectionSheet from '../AddToCollectionSheet.vue'
import CreateCollectionDialog from '../CreateCollectionDialog.vue'
import EditCollectionDialog from '../EditCollectionDialog.vue'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
  info: vi.fn<(message: string) => void>(),
  error: vi.fn<(message: string) => void>(),
  success: vi.fn<(message: string) => void>(),
  accessLevel: 'viewer',
}))

vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('vue-sonner', () => ({ toast: { info: mocks.info, error: mocks.error, success: mocks.success } }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn<() => void>(), replace: vi.fn<() => void>() }) }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ isSuperuser: { value: false } }) }))
vi.mock('@/features/library/composables/useLibraries', () => ({
  useLibraries: () => ({
    libraries: ref([{ id: 5, name: 'Fantasy', accessLevel: mocks.accessLevel }]),
    fetchLibraries: vi.fn<() => Promise<void>>(),
  }),
}))
vi.mock('@/composables/useLibraryQueryParam', () => ({ useLibraryQueryParam: () => ref(5) }))
vi.mock('@/features/book/composables/useMetadataSearch', () => ({
  useMetadataSearch: () => ({ results: ref([]), loadProviders: vi.fn<() => Promise<void>>(), search: vi.fn<() => Promise<void>>() }),
}))

const collection = {
  id: 10,
  name: 'Mine',
  icon: 'user',
  isOwner: true,
  isPublic: false,
  type: 'custom',
  libraryId: 5,
  coverAspectRatio: '2/3',
  bookCount: 0,
  memberCount: 0,
} as Collection

const slot = { template: '<div><slot /></div>' }
const global = {
  stubs: {
    Teleport: true,
    IconPicker: { template: '<i />' },
    GridShapePicker: true,
    Sheet: slot,
    SheetContent: slot,
    SheetHeader: slot,
    SheetTitle: slot,
    SheetDescription: slot,
  },
}

function respond(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }))
}

describe('collections of a person who only reads the library', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.accessLevel = 'viewer'
  })

  it.each([
    ['viewer', false],
    ['editor', true],
  ])('offers types and sharing on creation to a %s: %s', (accessLevel, offered) => {
    mocks.accessLevel = accessLevel
    const wrapper = mount(CreateCollectionDialog, { props: { open: true }, global })

    expect(wrapper.find('#create-collection-type').exists()).toBe(offered)
    expect(wrapper.text().includes('Visible to all users')).toBe(offered)
    expect(wrapper.text().includes('Only you will see this collection')).toBe(!offered)
  })

  it.each([
    ['viewer', false],
    ['editor', true],
  ])('offers sharing while editing to a %s: %s', (accessLevel, offered) => {
    mocks.accessLevel = accessLevel
    const wrapper = mount(EditCollectionDialog, { props: { open: true, collection }, global })
    expect(wrapper.text().includes('Visible to all users')).toBe(offered)
  })

  it.each([
    ['viewer', { type: 'group', join: 'AND', rules: [{ type: 'rule', field: 'attachedFile', operator: 'isPresent' }] }],
    ['editor', undefined],
  ])('lists the books a %s may add', async (accessLevel, filter) => {
    mocks.accessLevel = accessLevel
    mocks.api.mockImplementation(() => respond({ items: [], total: 0 }))
    const wrapper = mount(AddBooksToCollectionDialog, {
      props: { open: false, collectionId: 10, collectionName: 'Mine', libraryId: 5 },
      global,
    })
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(JSON.parse(String(mocks.api.mock.calls[0]?.[1]?.body)).filter).toEqual(filter)
  })

  async function openSheetAndAdd(addResponse: () => Promise<Response>) {
    mocks.api.mockImplementation((url) => (url.endsWith('/membership') ? respond([collection]) : addResponse()))
    const wrapper = mount(AddToCollectionSheet, {
      props: { open: true, selectionPayload: { bookIds: [1, 2, 3] }, initialLibraryId: 5 },
      global,
    })
    await flushPromises()
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Mine'))!
      .trigger('click')
    await flushPromises()
    return wrapper
  }

  it('adds from a selection, tells how many were left out, and offers no search for new books', async () => {
    const wrapper = await openSheetAndAdd(() => respond({ ...collection, bookCount: 2, skippedBookCount: 1 }))
    expect(wrapper.text()).not.toContain('Find')
    expect(wrapper.find('option[value="10"]').exists()).toBe(false)
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining('2 books'))
    expect(mocks.info).toHaveBeenCalledWith('1 book was left out because it has no files here.')
  })

  it.each([
    [COLLECTION_ERROR_CODES.bookLimit, 'A collection can hold up to 500 books.'],
    [COLLECTION_ERROR_CODES.booksWithoutFiles, 'Only books of this library that have files can be added.'],
    ['SOMETHING_ELSE', 'Failed to add to collection'],
  ])('explains %s', async (errorCode, message) => {
    await openSheetAndAdd(() => respond({ errorCode }, 403))
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining(message))
  })
})
