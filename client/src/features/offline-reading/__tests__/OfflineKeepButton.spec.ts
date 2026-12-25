import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { BookDetail } from '@bookorbit/types'
import OfflineKeepButton from '../components/OfflineKeepButton.vue'
import { keepBookWithPosition } from '../lib/keep-book'
import { getOfflineBook, removeOfflineBook } from '../lib/offline-books'

vi.mock('../lib/keep-book', () => ({ keepBookWithPosition: vi.fn<typeof keepBookWithPosition>() }))
vi.mock('../lib/offline-books', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/offline-books')>()
  return {
    ...actual,
    getOfflineBook: vi.fn<typeof actual.getOfflineBook>(),
    removeOfflineBook: vi.fn<typeof actual.removeOfflineBook>(),
  }
})
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() } }))

const book = (format: string) =>
  ({
    id: 5,
    title: 'Mistborn',
    folderPath: '/books/Mistborn',
    authors: [{ id: 1, name: 'Brandon Sanderson', sortName: null }],
    files: [{ id: 9, format, role: 'primary' }],
  }) as unknown as BookDetail

const stubs = {
  Tooltip: { template: '<div><slot /></div>' },
  TooltipTrigger: { template: '<div><slot /></div>' },
  TooltipContent: { template: '<span><slot /></span>' },
}

describe('OfflineKeepButton', () => {
  it('keeps the primary EPUB on the device and removes it again', async () => {
    vi.mocked(getOfflineBook).mockResolvedValue(null)
    vi.mocked(keepBookWithPosition).mockResolvedValue({} as never)
    const wrapper = mount(OfflineKeepButton, { props: { book: book('epub') }, global: { stubs } })
    await flushPromises()
    const button = wrapper.get('[data-testid="offline-keep"]')
    expect(button.attributes('aria-pressed')).toBe('false')
    await button.trigger('click')
    await flushPromises()
    expect(keepBookWithPosition).toHaveBeenCalledWith({ fileId: 9, bookId: 5, format: 'epub', title: 'Mistborn', authors: ['Brandon Sanderson'] })
    expect(button.attributes('aria-pressed')).toBe('true')
    await button.trigger('click')
    await flushPromises()
    expect(removeOfflineBook).toHaveBeenCalledWith(9)
    expect(button.attributes('aria-pressed')).toBe('false')
  })

  it('is disabled for formats the offline reader does not cover', async () => {
    vi.mocked(getOfflineBook).mockResolvedValue(null)
    const wrapper = mount(OfflineKeepButton, { props: { book: book('cbz') }, global: { stubs } })
    await flushPromises()
    expect(wrapper.get('[data-testid="offline-keep"]').attributes('disabled')).toBeDefined()
  })

  it('says that a book without a file has nothing to keep', async () => {
    vi.mocked(getOfflineBook).mockResolvedValue(null)
    const metadataOnly = { ...book('epub'), title: null, folderPath: null, files: [] } as unknown as BookDetail
    const wrapper = mount(OfflineKeepButton, { props: { book: metadataOnly }, global: { stubs } })
    await flushPromises()
    const button = wrapper.get('[data-testid="offline-keep"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-label')).toBe('This book has no file yet, so there is nothing to keep offline')
  })
})
