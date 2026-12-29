import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import type { BookCard, BooksPage, Collection } from '@bookorbit/types'
import AddBooksToCollectionDialog from '../AddBooksToCollectionDialog.vue'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(),
  addBooksToCollection: vi.fn<(collectionId: number, payload: { bookIds: number[] }) => Promise<Collection>>(),
}))

vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ isSuperuser: { value: true } }) }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('@/features/collection/composables/useCollections', () => ({
  useCollections: () => ({ addBooksToCollection: mocks.addBooksToCollection }),
}))

const stubs = {
  Sheet: { props: ['open'], emits: ['update:open'], template: '<div v-if="open"><slot /></div>' },
  SheetContent: { template: '<div role="dialog"><slot /></div>' },
  SheetHeader: { template: '<div><slot /></div>' },
  SheetTitle: { template: '<h2><slot /></h2>' },
  SheetDescription: { template: '<p><slot /></p>' },
  Button: {
    props: ['disabled', 'type', 'variant'],
    emits: ['click'],
    template: '<button :disabled="disabled" :type="type" @click="$emit(\'click\', $event)"><slot /></button>',
  },
  Input: {
    props: ['modelValue', 'placeholder'],
    emits: ['update:modelValue'],
    template: '<input v-bind="$attrs" :value="modelValue" :placeholder="placeholder" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
}

function makeBook(id: number, title: string): BookCard {
  return {
    id,
    libraryId: 5,
    status: 'present',
    coverAspectRatio: '2/3',
    title,
    authors: ['N. K. Jemisin'],
    seriesId: null,
    seriesName: null,
    seriesIndex: null,
    files: [],
    publishedDate: null,
    publishedYear: 2020,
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
  }
}

function page(items: BookCard[], total = items.length): BooksPage {
  return { items, total, page: 0, size: 20 }
}

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response
}

function mountDialog() {
  return mount(AddBooksToCollectionDialog, {
    props: { open: false, collectionId: 12, collectionName: 'Fantasy', libraryId: 5 },
    global: { stubs },
  })
}

describe('AddBooksToCollectionDialog', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    mocks.api.mockReset()
    mocks.addBooksToCollection.mockReset()
    mocks.addBooksToCollection.mockResolvedValue({} as Collection)
  })

  it('searches paginated books only in the selected library', async () => {
    mocks.api
      .mockResolvedValueOnce(jsonResponse(page([makeBook(1, 'The Fifth Season')], 21)))
      .mockResolvedValueOnce(jsonResponse(page([makeBook(2, 'The Obelisk Gate')], 21)))
      .mockResolvedValueOnce(jsonResponse(page([makeBook(3, 'The Stone Sky')], 21)))
    const wrapper = mountDialog()
    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(mocks.api.mock.calls[0]?.[0]).toBe('/api/v1/libraries/5/books')
    expect(JSON.parse(String(mocks.api.mock.calls[0]?.[1]?.body))).toMatchObject({
      sort: [{ field: 'title', dir: 'asc' }],
      pagination: { page: 0, size: 20 },
    })

    await wrapper.get('input[aria-label="Search books"]').setValue('Obelisk')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(JSON.parse(String(mocks.api.mock.calls[1]?.[1]?.body))).toMatchObject({ q: 'Obelisk', pagination: { page: 0 } })

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Next')
      ?.trigger('click')
    await flushPromises()
    expect(JSON.parse(String(mocks.api.mock.calls[2]?.[1]?.body))).toMatchObject({ pagination: { page: 1 } })
  })

  it('does not mutate until books are selected and submits only the selected ids', async () => {
    mocks.api.mockResolvedValue(jsonResponse(page([makeBook(7, 'The Fifth Season'), makeBook(8, 'The Obelisk Gate')])))
    const wrapper = mountDialog()
    await wrapper.setProps({ open: true })
    await flushPromises()

    const addButton = wrapper.findAll('button').find((button) => button.text() === 'Add selected books')
    expect(addButton?.element.disabled).toBe(true)
    await addButton?.trigger('click')
    expect(mocks.addBooksToCollection).not.toHaveBeenCalled()

    const firstCheckbox = wrapper.get('input[type="checkbox"][value="7"]')
    const firstCheckboxElement = firstCheckbox.element as HTMLInputElement
    firstCheckboxElement.checked = true
    await firstCheckbox.trigger('change')
    const secondCheckbox = wrapper.get('input[type="checkbox"][value="8"]')
    const secondCheckboxElement = secondCheckbox.element as HTMLInputElement
    secondCheckboxElement.checked = true
    await secondCheckbox.trigger('change')
    expect(wrapper.text()).toContain('2 books selected')
    expect(addButton?.element.disabled).toBe(false)
    await addButton?.trigger('click')
    await flushPromises()

    expect(mocks.addBooksToCollection).toHaveBeenCalledWith(12, { bookIds: [7, 8] })
    expect(wrapper.emitted('added')).toHaveLength(1)
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('shows search and mutation failures without discarding selected ids', async () => {
    mocks.api.mockResolvedValueOnce(jsonResponse({}, 500)).mockResolvedValueOnce(jsonResponse(page([makeBook(9, 'Emergency Skin')])))
    const wrapper = mountDialog()
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Could not load available books')

    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    const checkbox = wrapper.get('input[type="checkbox"][value="9"]')
    const checkboxElement = checkbox.element as HTMLInputElement
    checkboxElement.checked = true
    await checkbox.trigger('change')
    mocks.addBooksToCollection.mockRejectedValueOnce(new Error('network error'))
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Add selected books')
      ?.trigger('click')
    await flushPromises()

    expect(mocks.addBooksToCollection).toHaveBeenCalledWith(12, { bookIds: [9] })
    expect(wrapper.get('[role="alert"]').text()).toContain('Could not add the selected books')
    expect((wrapper.get('input[type="checkbox"][value="9"]').element as HTMLInputElement).checked).toBe(true)
  })
})
