import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { ref } from 'vue'
import type { Collection } from '@bookorbit/types'
import CreateCollectionDialog from '../CreateCollectionDialog.vue'

const mockState = vi.hoisted(() => ({
  createCollection:
    vi.fn<
      (
        name: string,
        icon: string,
        description?: string,
        isPublic?: boolean,
        libraryId?: number,
        type?: string,
        authorId?: number,
        seriesId?: number,
      ) => Promise<Collection>
    >(),
  push: vi.fn<() => void>(),
  fetchLibraries: vi.fn<() => Promise<void>>(),
  libraryId: null as { value: number | null } | null,
}))

vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ isSuperuser: { value: true } }) }))
vi.mock('../../composables/useCollections', () => ({
  useCollections: () => ({ createCollection: mockState.createCollection }),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockState.push }),
}))

vi.mock('@/features/library/composables/useLibraries', () => ({
  useLibraries: () => ({
    libraries: [{ id: 1, name: 'Fiction' }],
    fetchLibraries: mockState.fetchLibraries,
  }),
}))

vi.mock('@/composables/useLibraryQueryParam', () => ({
  useLibraryQueryParam: () => mockState.libraryId,
}))

function makeCollection(overrides: Partial<Collection> = {}): Collection {
  return {
    id: 4,
    userId: 7,
    name: 'Favorites',
    icon: 'FolderOpen',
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
    type: 'custom',
    authorId: null,
    seriesId: null,
    legacyAssignmentRequired: false,
    followingEnabled: false,
    autoAddEnabled: false,
    ...overrides,
  }
}

const IconPickerStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h('input', {
        class: 'icon-picker',
        value: props.modelValue,
        onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
      })
  },
})

function mountDialog(props: Record<string, unknown> = {}) {
  return mount(CreateCollectionDialog, {
    props: { open: true, ...props },
    global: { stubs: { Teleport: true, IconPicker: IconPickerStub } },
  })
}

async function fillRequiredFields(wrapper: ReturnType<typeof mountDialog>, name: string): Promise<void> {
  await wrapper.find('input[type="text"]').setValue(name)
  await wrapper.find('.icon-picker').setValue('FolderOpen')
}

describe('CreateCollectionDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.libraryId = ref<number | null>(null)
    mockState.createCollection.mockResolvedValue(makeCollection())
  })

  it('creates a private collection and routes to it', async () => {
    const wrapper = mountDialog()

    await wrapper.find('select').setValue('1')
    await fillRequiredFields(wrapper, 'Favorites')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mockState.createCollection).toHaveBeenCalledWith('Favorites', 'FolderOpen', undefined, undefined, 1, 'custom', undefined, undefined)
    expect(mockState.push).toHaveBeenCalledWith({ name: 'collection', params: { id: 4 } })
  })

  it('preselects the library when opened from its library page', async () => {
    const wrapper = mountDialog({ initialLibraryId: 1 })

    await fillRequiredFields(wrapper, 'Favorites')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mockState.createCollection).toHaveBeenCalledWith('Favorites', 'FolderOpen', undefined, undefined, 1, 'custom', undefined, undefined)
  })

  it('moves focus into the dialog and wraps keyboard focus', async () => {
    const wrapper = mount(CreateCollectionDialog, {
      props: { open: true },
      attachTo: document.body,
      global: { stubs: { IconPicker: IconPickerStub } },
    })
    await flushPromises()

    const nameInput = document.body.querySelector('#create-collection-name')
    const dialog = document.body.querySelector('[role="dialog"]')
    const focusable = dialog?.querySelectorAll<HTMLElement>(
      'input:not([disabled]), button:not([disabled]), select:not([disabled]), textarea:not([disabled])',
    )
    const firstFocusable = focusable?.item(0)
    const lastFocusable = focusable?.item((focusable?.length ?? 0) - 1)
    expect(document.activeElement).toBe(nameInput)

    firstFocusable?.focus()
    firstFocusable?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))
    await flushPromises()

    expect(document.activeElement).toBe(lastFocusable)
    firstFocusable?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('associates the description field with its label and keeps the dialog description unique', () => {
    const wrapper = mountDialog()
    const descriptionField = wrapper.find('textarea')

    expect(descriptionField.attributes('id')).toBe('create-collection-description-input')
    expect(wrapper.find(`label[for="${descriptionField.attributes('id')}"]`).exists()).toBe(true)
    expect(wrapper.findAll('#create-collection-description')).toHaveLength(1)
  })

  it('does not submit without a name', async () => {
    const wrapper = mountDialog()

    await wrapper.find('.icon-picker').setValue('FolderOpen')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(mockState.createCollection).not.toHaveBeenCalled()
  })
})
