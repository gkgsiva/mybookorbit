import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryStats } from '@bookorbit/types'
import LibrarySummaryPanel from '../LibrarySummaryPanel.vue'

const api = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api, setOnAuthFailure: vi.fn<() => void>() }))

const stats: LibraryStats = {
  totalBooks: 6,
  totalKnownBooks: 8,
  booksWithFiles: 5,
  metadataOnlyBooks: 2,
  missingPhysicalFileBooks: 1,
  totalSizeBytes: 1200,
  formatCounts: { epub: 5 },
  heldFormatCounts: { epub: 5 },
}

describe('LibrarySummaryPanel', () => {
  beforeEach(() => {
    api.mockResolvedValue({
      ok: true,
      json: async () => ({ items: [] }),
    })
  })

  it('shows distinct counts for known books, attached files, metadata-only books, and missing files', () => {
    const wrapper = mount(LibrarySummaryPanel, { props: { libraryId: 7, stats } })

    expect(wrapper.text()).toContain('8 books')
    expect(wrapper.text()).toContain('5 with files')
    expect(wrapper.text()).toContain('2 metadata-only')
    expect(wrapper.text()).toContain('1 missing')
  })

  it('does not render a partial summary when availability counts are unavailable', () => {
    const wrapper = mount(LibrarySummaryPanel, {
      props: { libraryId: 7, stats: { ...stats, booksWithFiles: undefined, metadataOnlyBooks: undefined, missingPhysicalFileBooks: undefined } },
    })

    expect(wrapper.findAll('section')).toHaveLength(1)
  })

  it('loads a small, library-scoped recent-books page in descending added order', async () => {
    mount(LibrarySummaryPanel, { props: { libraryId: 19, stats } })
    await Promise.resolve()

    expect(api).toHaveBeenCalledWith(
      '/api/v1/libraries/19/books',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          sort: [
            { field: 'addedAt', dir: 'desc' },
            { field: 'title', dir: 'asc' },
          ],
          pagination: { page: 0, size: 5 },
          collapseLinked: true,
        }),
      }),
    )
  })

  it('reloads recent books when the selected library changes', async () => {
    const wrapper = mount(LibrarySummaryPanel, { props: { libraryId: 19, stats } })
    await flushPromises()
    await wrapper.setProps({ libraryId: 20 })
    await flushPromises()

    expect(api).toHaveBeenLastCalledWith('/api/v1/libraries/20/books', expect.any(Object))
  })

  it('loads the recent books again when the library gains a book', async () => {
    const wrapper = mount(LibrarySummaryPanel, { props: { libraryId: 7, stats } })
    await flushPromises()
    const calls = api.mock.calls.length

    await wrapper.setProps({ stats: { ...stats, totalKnownBooks: (stats.totalKnownBooks ?? 0) + 1 } })
    await flushPromises()

    expect(api.mock.calls).toHaveLength(calls + 1)
  })
})
