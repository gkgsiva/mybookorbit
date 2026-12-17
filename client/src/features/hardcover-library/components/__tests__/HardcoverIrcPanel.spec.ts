import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IrcJobView } from '@bookorbit/types'
import HardcoverIrcPanel from '../HardcoverIrcPanel.vue'
import { fetchIrcJob, startIrcDownload, startIrcSearch } from '../../api/hardcover-library.api'

vi.mock('../../api/hardcover-library.api', () => ({
  startIrcSearch: vi.fn<(libraryId: number, bookId: number, query?: string) => Promise<IrcJobView>>(),
  startIrcDownload: vi.fn<(libraryId: number, bookId: number, searchJobId: string, index: number) => Promise<IrcJobView>>(),
  fetchIrcJob: vi.fn<(libraryId: number, bookId: number, jobId: string) => Promise<IrcJobView>>(),
}))

const base: IrcJobView = {
  id: 's1',
  kind: 'search',
  state: 'running',
  status: 'Searching',
  error: null,
  reason: null,
  query: 'Brandon Sanderson Mistborn',
  results: null,
  best: null,
  bestSure: false,
  title: null,
  bot: null,
  fileName: null,
  received: 0,
  size: 0,
}

describe('HardcoverIrcPanel', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('searches, lists ranked results and downloads the pick', async () => {
    vi.useFakeTimers()
    vi.mocked(startIrcSearch).mockResolvedValue(base)
    vi.mocked(fetchIrcJob).mockResolvedValueOnce({
      ...base,
      state: 'done',
      status: '2 results.',
      best: 4,
      bestSure: true,
      results: [
        {
          index: 4,
          bot: 'BookBot',
          title: 'Brandon Sanderson - Mistborn.epub',
          size: '1MB',
          ext: 'epub',
          bytes: 1048576,
          score: 18,
          match: 10,
          why: ['EPUB: your 1st format'],
          warn: [],
        },
        {
          index: 1,
          bot: 'Other',
          title: 'Mistborn (sample).epub',
          size: '10KB',
          ext: 'epub',
          bytes: 10240,
          score: 3,
          match: 9,
          why: [],
          warn: ['looks like a sample'],
        },
      ],
    })
    const wrapper = mount(HardcoverIrcPanel, { props: { libraryId: 3, bookId: 5, initialQuery: 'Brandon Sanderson Mistborn' } })
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(startIrcSearch).toHaveBeenCalledWith(3, 5, 'Brandon Sanderson Mistborn')
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(wrapper.text()).toContain('Best')
    expect(wrapper.text()).toContain('looks like a sample')

    vi.mocked(startIrcDownload).mockResolvedValue({ ...base, id: 'd1', kind: 'download', status: 'Requesting the book from BookBot' })
    vi.mocked(fetchIrcJob).mockResolvedValueOnce({ ...base, id: 'd1', kind: 'download', state: 'done', status: 'Downloaded Mistborn.epub.' })
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Download'))!
      .trigger('click')
    await flushPromises()
    expect(startIrcDownload).toHaveBeenCalledWith(3, 5, 's1', 4)
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(wrapper.text()).toContain('Downloaded Mistborn.epub.')
    expect(wrapper.emitted('downloaded')).toHaveLength(1)
  })
})
