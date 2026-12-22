import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { LibraryStats } from '@bookorbit/types'
import LibrarySummaryPanel from '../LibrarySummaryPanel.vue'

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
  it('shows distinct counts for known books, attached files, metadata-only books, and missing files', () => {
    const wrapper = mount(LibrarySummaryPanel, { props: { stats } })

    expect(wrapper.text()).toContain('8 books')
    expect(wrapper.text()).toContain('5 with files')
    expect(wrapper.text()).toContain('2 metadata-only')
    expect(wrapper.text()).toContain('1 missing')
  })

  it('does not render a partial summary when availability counts are unavailable', () => {
    const wrapper = mount(LibrarySummaryPanel, {
      props: { stats: { ...stats, booksWithFiles: undefined, metadataOnlyBooks: undefined, missingPhysicalFileBooks: undefined } },
    })

    expect(wrapper.find('section').exists()).toBe(false)
  })
})
