import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { HardcoverBucketFile, HardcoverFolderFilesPage, HardcoverUnmatchedBook } from '@bookorbit/types'
import HardcoverUnmatchedRow from '../HardcoverUnmatchedRow.vue'
import { fetchBucketFolders, fetchFolderFiles, searchBucketFiles } from '../../api/hardcover-library.api'

vi.mock('../../api/hardcover-library.api', () => ({
  searchBucketFiles: vi.fn<(libraryId: number, q: string) => Promise<HardcoverBucketFile[]>>(),
  fetchBucketFolders: vi.fn<(prefix: string) => Promise<string[]>>(),
  fetchFolderFiles: vi.fn<(libraryId: number, prefix: string, direct?: boolean) => Promise<HardcoverFolderFilesPage>>(),
}))

const book: HardcoverUnmatchedBook = {
  bookId: 5,
  hardcoverBookId: 101,
  title: 'The Final Empire',
  authors: ['Brandon Sanderson'],
  seriesName: 'Mistborn',
  seriesPosition: '1',
  matchError: null,
  suggestions: [{ key: 'b/Sanderson - The Final Empire.epub', name: 'Sanderson - The Final Empire.epub', folder: 'b', sizeBytes: 2048, score: 100 }],
}

describe('HardcoverUnmatchedRow', () => {
  it('links to scurry with the author and title searched when scurry is set', () => {
    const wrapper = mount(HardcoverUnmatchedRow, {
      props: { libraryId: 3, book: { ...book, title: 'The Final Empire (Mistborn)' }, pending: false, scurryUrl: 'https://scurry.example.net' },
    })
    const link = wrapper.get('[data-testid="scurry-link"]')
    expect(link.attributes('href')).toBe('https://scurry.example.net/?q=Brandon%20Sanderson%20The%20Final%20Empire')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
  })

  it('has no scurry link when scurry is not set', () => {
    const wrapper = mount(HardcoverUnmatchedRow, { props: { libraryId: 3, book, pending: false, scurryUrl: null } })
    expect(wrapper.find('[data-testid="scurry-link"]').exists()).toBe(false)
  })

  it('shows the book with its series and matches a suggested file', async () => {
    const wrapper = mount(HardcoverUnmatchedRow, { props: { libraryId: 3, book, pending: false } })
    expect(wrapper.text()).toContain('Brandon Sanderson · Mistborn #1')
    expect(wrapper.text()).toContain('100')
    const match = wrapper.findAll('button').find((b) => b.text().includes('Match'))
    await match!.trigger('click')
    expect(wrapper.emitted('match')).toEqual([['b/Sanderson - The Final Empire.epub']])
  })

  it('searches the bucket from Choose file and matches a result', async () => {
    vi.useFakeTimers()
    vi.mocked(searchBucketFiles).mockResolvedValue([{ key: 'x/Final Empire.pdf', name: 'Final Empire.pdf', folder: 'x', sizeBytes: 3 * 1024 * 1024 }])
    const wrapper = mount(HardcoverUnmatchedRow, { props: { libraryId: 3, book: { ...book, suggestions: [] }, pending: false } })
    vi.mocked(fetchBucketFolders).mockResolvedValue([])
    vi.mocked(fetchFolderFiles).mockResolvedValue({ files: [], truncated: false })
    await wrapper.find('button[aria-expanded]').trigger('click')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Search by name')!
      .trigger('click')
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()
    expect(searchBucketFiles).toHaveBeenCalledWith(3, 'The Final Empire')
    expect(wrapper.text()).toContain('3.0 MB')
    const match = wrapper.findAll('button').find((b) => b.text() === 'Match')
    await match!.trigger('click')
    expect(wrapper.emitted('match')).toEqual([['x/Final Empire.pdf']])
    vi.useRealTimers()
  })

  it('opens a bucket browser at the library folder from Choose file', async () => {
    vi.mocked(fetchBucketFolders).mockResolvedValueOnce(['Mistborn']).mockResolvedValueOnce([])
    vi.mocked(fetchFolderFiles)
      .mockResolvedValueOnce({ files: [], truncated: false })
      .mockResolvedValueOnce({
        files: [{ key: 'books/Mistborn/Final Empire.epub', name: 'Final Empire.epub', folder: 'books/Mistborn', sizeBytes: 2048, linked: false }],
        truncated: false,
      })
    const wrapper = mount(HardcoverUnmatchedRow, {
      props: { libraryId: 3, book: { ...book, suggestions: [] }, pending: false, bucketPrefix: 'books/' },
    })
    await wrapper.find('button[aria-expanded]').trigger('click')
    await flushPromises()
    expect(fetchBucketFolders).toHaveBeenCalledWith('books/')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Mistborn')!
      .trigger('click')
    await flushPromises()
    expect(fetchFolderFiles).toHaveBeenLastCalledWith(3, 'books/Mistborn/', true)
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Match')!
      .trigger('click')
    expect(wrapper.emitted('match')).toEqual([['books/Mistborn/Final Empire.epub']])
  })

  it('hides the actions while a match runs', () => {
    const wrapper = mount(HardcoverUnmatchedRow, { props: { libraryId: 3, book, pending: true } })
    expect(wrapper.text()).toContain('Matching')
    expect(wrapper.findAll('button')).toHaveLength(0)
  })
})
