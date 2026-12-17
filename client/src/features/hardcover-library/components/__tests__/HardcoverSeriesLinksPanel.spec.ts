import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { HardcoverLibraryJobStatus, HardcoverSeriesCandidate, HardcoverSeriesLinkPage } from '@bookorbit/types'
import HardcoverSeriesLinksPanel from '../HardcoverSeriesLinksPanel.vue'
import { fetchSeriesCandidates, fetchSeriesLinks, updateSeriesLink } from '../../api/hardcover-library.api'

vi.mock('../../api/hardcover-library.api', () => ({
  fetchSeriesLinks: vi.fn<() => Promise<HardcoverSeriesLinkPage>>(),
  fetchSeriesCandidates: vi.fn<() => Promise<HardcoverSeriesCandidate[]>>(),
  updateSeriesLink: vi.fn<() => Promise<HardcoverLibraryJobStatus>>(),
}))

const base = { bookCount: 2, withFile: 1, hardcoverSeriesName: null, hardcoverCount: null, matchedBy: null, mode: 'auto' as const, filling: false }

describe('Hardcover series gaps panel', () => {
  it('shows how each series is filled, changes its mode, and links one through Fill gaps', async () => {
    vi.mocked(fetchSeriesLinks).mockResolvedValue({
      page: 1,
      size: 20,
      total: 2,
      items: [
        {
          ...base,
          seriesId: 1,
          name: 'Mistborn',
          hardcoverSeriesId: 997,
          hardcoverSeriesName: 'Mistborn',
          hardcoverCount: 7,
          matchedBy: 'book',
          filling: true,
        },
        { ...base, seriesId: 2, name: 'Stormlight', hardcoverSeriesId: null },
      ],
    })
    vi.mocked(fetchSeriesCandidates).mockResolvedValue([{ id: 555, name: 'The Stormlight Archive', count: 5, author: 'Brandon Sanderson' }])
    vi.mocked(updateSeriesLink).mockResolvedValue({ state: 'running' } as HardcoverLibraryJobStatus)
    const wrapper = mount(HardcoverSeriesLinksPanel, { props: { libraryId: 3 }, global: { stubs: { RouterLink: RouterLinkStub } } })
    await flushPromises()
    expect(fetchSeriesLinks).toHaveBeenCalledWith(3, 1, 20, '', 'gaps')
    const rows = wrapper.findAll('li.space-y-2')
    expect(rows[0]!.text()).toContain('Hardcover: Mistborn (7 books, 5 missing)')
    expect(rows[0]!.text()).toContain('Missing volumes added')
    expect(rows[1]!.text()).toContain('Not linked to Hardcover')

    await rows[0]!.find('select').setValue('ignore')
    await flushPromises()
    expect(updateSeriesLink).toHaveBeenCalledWith(3, 1, { mode: 'ignore' })

    const fill = rows[1]!.findAll('button').find((b) => b.text().includes('Fill gaps'))!
    await fill.trigger('click')
    await flushPromises()
    expect(fetchSeriesCandidates).toHaveBeenCalledWith(3, 2)
    const candidate = wrapper.findAll('button').find((b) => b.text().includes('The Stormlight Archive'))!
    await candidate.trigger('click')
    await flushPromises()
    expect(updateSeriesLink).toHaveBeenCalledWith(3, 2, { hardcoverSeriesId: 555, mode: 'fill' })
    expect(wrapper.text()).toContain('The library is syncing')
  })
})
