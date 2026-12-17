import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { HardcoverBucketFile, HardcoverMatchedBook } from '@bookorbit/types'
import HardcoverMatchedRow from '../HardcoverMatchedRow.vue'
import { searchBucketFiles } from '../../api/hardcover-library.api'

vi.mock('../../api/hardcover-library.api', () => ({
  searchBucketFiles: vi.fn<(libraryId: number, q: string) => Promise<HardcoverBucketFile[]>>(),
}))

const book: HardcoverMatchedBook = {
  bookId: 5,
  hardcoverBookId: 101,
  title: 'The Final Empire',
  authors: ['Brandon Sanderson'],
  seriesName: 'Mistborn',
  seriesPosition: '1',
  objectKey: 'books/Sanderson/The Final Empire.epub',
  matchedAt: '2026-12-17T09:00:00.000Z',
}

const button = (wrapper: ReturnType<typeof mount>, text: string) => wrapper.findAll('button').find((b) => b.text().includes(text))!

describe('HardcoverMatchedRow', () => {
  it('shows the linked file and unmatches only after confirming', async () => {
    const wrapper = mount(HardcoverMatchedRow, { props: { libraryId: 3, book, pending: false } })
    expect(wrapper.text()).toContain('The Final Empire.epub')
    expect(wrapper.text()).toContain('books/Sanderson')
    await button(wrapper, 'Unmatch').trigger('click')
    expect(wrapper.emitted('unmatch')).toBeUndefined()
    expect(wrapper.text()).toContain('The file stays in the bucket')
    await button(wrapper, 'Unmatch').trigger('click')
    expect(wrapper.emitted('unmatch')).toHaveLength(1)
  })

  it('changes the file to a searched bucket file', async () => {
    vi.useFakeTimers()
    vi.mocked(searchBucketFiles).mockResolvedValue([{ key: 'x/Final Empire.pdf', name: 'Final Empire.pdf', folder: 'x', sizeBytes: 2048 }])
    const wrapper = mount(HardcoverMatchedRow, { props: { libraryId: 3, book, pending: false } })
    await button(wrapper, 'Change file').trigger('click')
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()
    expect(searchBucketFiles).toHaveBeenCalledWith(3, 'The Final Empire')
    await button(wrapper, 'Use this file').trigger('click')
    expect(wrapper.emitted('change')).toEqual([['x/Final Empire.pdf']])
    vi.useRealTimers()
  })

  it('hides the actions while working', () => {
    const wrapper = mount(HardcoverMatchedRow, { props: { libraryId: 3, book, pending: true } })
    expect(wrapper.text()).toContain('Working')
    expect(wrapper.findAll('button')).toHaveLength(0)
  })
})
