import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HardcoverLibrarySummary } from '@bookorbit/types'
import HardcoverGetBookPanel from '../HardcoverGetBookPanel.vue'
import { fetchHardcoverLibrary, fetchHardcoverLibraryIds } from '../../api/hardcover-library.api'

vi.mock('../../api/hardcover-library.api', () => ({
  fetchHardcoverLibrary: vi.fn<(libraryId: number) => Promise<HardcoverLibrarySummary>>(),
  fetchHardcoverLibraryIds: vi.fn<() => Promise<number[]>>(),
}))

const book = { id: 5, libraryId: 3, status: 'missing', title: 'The Final Empire (Mistborn)', authors: [{ name: 'Brandon Sanderson' }] }

function summary(overrides: Partial<HardcoverLibrarySummary>): HardcoverLibrarySummary {
  return { libraryId: 3, ircEnabled: true, scurryUrl: 'https://scurry.example.net', ...overrides } as HardcoverLibrarySummary
}

function mountPanel(props = book) {
  return mount(HardcoverGetBookPanel, { props: { book: props }, global: { stubs: { RouterLink: RouterLinkStub } } })
}

describe('HardcoverGetBookPanel', () => {
  beforeEach(() => {
    vi.mocked(fetchHardcoverLibraryIds).mockResolvedValue([3])
  })

  it('offers IRC and scurry for a Hardcover book without a file', async () => {
    vi.mocked(fetchHardcoverLibrary).mockResolvedValue(summary({}))
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="irc-toggle"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="scurry-link"]').attributes('href')).toBe(
      'https://scurry.example.net/?q=Brandon%20Sanderson%20The%20Final%20Empire',
    )
    expect(wrapper.find('[data-testid="download-hint"]').exists()).toBe(false)
  })

  it('says which config var is missing when scurry is not set', async () => {
    vi.mocked(fetchHardcoverLibrary).mockResolvedValue(summary({ scurryUrl: null }))
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="scurry-link"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="download-hint"]').text()).toContain('SCURRY_URL')
  })

  it('stays hidden for a book that has a file', async () => {
    const wrapper = mountPanel({ ...book, status: 'present' })
    await flushPromises()
    expect(wrapper.find('[data-testid="hardcover-get-book"]').exists()).toBe(false)
  })
})
