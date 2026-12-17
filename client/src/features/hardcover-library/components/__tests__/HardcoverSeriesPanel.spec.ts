import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { HardcoverNextBook, HardcoverSeriesPage } from '@bookorbit/types'
import HardcoverSeriesPanel from '../HardcoverSeriesPanel.vue'
import HardcoverNextPanel from '../HardcoverNextPanel.vue'
import { fetchNextToRead, fetchSeries } from '../../api/hardcover-library.api'

vi.mock('../../api/hardcover-library.api', () => ({
  fetchSeries: vi.fn<() => Promise<HardcoverSeriesPage>>(),
  fetchNextToRead: vi.fn<() => Promise<HardcoverNextBook[]>>(),
}))

const stubs = { RouterLink: RouterLinkStub }

describe('Hardcover progress panels', () => {
  it('shows each series with its books, files and read marks, and filters to series with gaps', async () => {
    vi.mocked(fetchSeries).mockResolvedValue({
      page: 1,
      size: 20,
      total: 1,
      items: [
        {
          shelfId: 1,
          name: 'Mistborn',
          collectionId: 4,
          owned: 1,
          read: 1,
          books: [
            { hardcoverBookId: 101, bookId: 5, title: 'The Final Empire', position: 1, hasFile: true, hardcoverStatus: 3 },
            { hardcoverBookId: 102, bookId: 6, title: 'The Well of Ascension', position: 2, hasFile: false, hardcoverStatus: null },
          ],
        },
      ],
    })
    const wrapper = mount(HardcoverSeriesPanel, { props: { libraryId: 3 }, global: { stubs } })
    await flushPromises()
    expect(wrapper.text()).toContain('Mistborn')
    expect(wrapper.text()).toContain('1 of 2 with a file · 1 read')
    expect(wrapper.find('[title="The Well of Ascension · no file yet"]').exists()).toBe(true)
    await wrapper.find('input[type="checkbox"]').setValue(true)
    await flushPromises()
    expect(fetchSeries).toHaveBeenLastCalledWith(3, 1, 20, '', true)
  })

  it('lists what to read next with the reason and whether a file is there', async () => {
    vi.mocked(fetchNextToRead).mockResolvedValue([
      {
        bookId: 6,
        title: 'The Well of Ascension',
        authors: ['Brandon Sanderson'],
        seriesName: 'Mistborn',
        seriesPosition: '2',
        hasFile: false,
        reason: 'series',
      },
    ])
    const wrapper = mount(HardcoverNextPanel, { props: { libraryId: 3 }, global: { stubs } })
    await flushPromises()
    expect(wrapper.text()).toContain('The Well of Ascension')
    expect(wrapper.text()).toContain('Brandon Sanderson · Mistborn #2')
    expect(wrapper.text()).toContain('Next in series')
    expect(wrapper.text()).toContain('No file yet')
  })
})
