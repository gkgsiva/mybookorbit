import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { HardcoverBucketFile, HardcoverUnmatchedBook } from '@bookorbit/types'
import HardcoverUnmatchedRow from '../HardcoverUnmatchedRow.vue'
import { searchBucketFiles } from '../../api/hardcover-library.api'

vi.mock('../../api/hardcover-library.api', () => ({
  searchBucketFiles: vi.fn<(libraryId: number, q: string) => Promise<HardcoverBucketFile[]>>(),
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
    await wrapper.find('button[aria-expanded]').trigger('click')
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()
    expect(searchBucketFiles).toHaveBeenCalledWith(3, 'The Final Empire')
    expect(wrapper.text()).toContain('3.0 MB')
    const match = wrapper.findAll('button').find((b) => b.text() === 'Match')
    await match!.trigger('click')
    expect(wrapper.emitted('match')).toEqual([['x/Final Empire.pdf']])
    vi.useRealTimers()
  })

  it('hides the actions while a match runs', () => {
    const wrapper = mount(HardcoverUnmatchedRow, { props: { libraryId: 3, book, pending: true } })
    expect(wrapper.text()).toContain('Matching')
    expect(wrapper.findAll('button')).toHaveLength(0)
  })
})
