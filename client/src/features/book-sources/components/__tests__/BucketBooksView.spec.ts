import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BucketBook, BucketBooksStatus } from '@bookorbit/types'

const api = vi.hoisted(() => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>())

vi.mock('@/lib/api', () => ({ api }))
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: '3' } }) }))
vi.mock('@/features/library/composables/useLibraries', () => ({ useLibraries: () => ({ libraries: { value: [{ id: 3, name: 'Novels' }] } }) }))

import BucketBooksView from '../../views/BucketBooksView.vue'

const book = (workId: string, fields: Partial<BucketBook> = {}): BucketBook => ({
  workId,
  title: workId,
  authors: ['Frank Herbert'],
  seriesName: null,
  seriesIndex: null,
  clear: true,
  pending: false,
  hidden: false,
  error: null,
  files: [{ key: `old/${workId}.epub`, name: `${workId}.epub`, folder: 'old', sizeBytes: 10 }],
  state: 'new',
  matches: [],
  ...fields,
})
const IDLE = { running: false, total: 0, processed: 0, created: 0, attached: 0, present: 0, unsure: 0, failed: 0 }
let status: BucketBooksStatus
let sent: { method: string; path: string; body: unknown }[]

async function mountView() {
  const wrapper = mount(BucketBooksView, { global: { stubs: { RouterLink: true } } })
  await flushPromises()
  return wrapper
}

describe('BucketBooksView', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
    status = {
      scan: { running: false, total: 0, processed: 0, failed: 0, finishedAt: '2026-12-27T00:00:00Z', error: null, truncated: false },
      create: IDLE,
    }
    const items = [
      book('dune'),
      book('front', {
        clear: false,
        state: 'similar',
        matches: [
          { bookId: 8, title: 'Front A', authors: [], hasFiles: true },
          { bookId: 9, title: 'Front B', authors: [], hasFiles: false },
        ],
      }),
      book('emma', { state: 'withFile', matches: [{ bookId: 7, title: 'Emma', authors: [], hasFiles: true }] }),
    ]
    api.mockImplementation(async (url, init) => {
      const path = url.replace('/api/v1/book-sources', '')
      if (init) sent.push({ method: init.method!, path, body: JSON.parse(init.body as string) })
      if (init?.method === 'PATCH') return Response.json({ workId: 'dune2' })
      if (path === '/bucket/scan') return Response.json({ ...status.scan, running: true, finishedAt: null })
      if (init) return Response.json({ ...IDLE, running: true, total: 3 })
      if (path.endsWith('/status')) return Response.json(status)
      return Response.json({ items, page: 1, size: 25, total: 3, counts: { clear: 2, check: 1, hidden: 0 } })
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    api.mockReset()
  })

  it('reads the bucket by itself when the server has not done so yet', async () => {
    await mountView()
    expect(sent).toEqual([])
    status.scan.finishedAt = null
    await mountView()
    expect(sent.map(({ path }) => path)).toEqual(['/bucket/scan'])
  })

  it('creates every clear book with the chosen options', async () => {
    const wrapper = await mountView()
    await wrapper.get('[data-test="create-clear"]').trigger('click')
    expect(sent).toEqual([{ method: 'POST', path: '/libraries/3/new-books/clear', body: { allFormats: false, findDetails: true } }])
  })

  it('ticks nothing in advance, and sends what to do with books that may be there already', async () => {
    const wrapper = await mountView()
    expect(wrapper.get('[data-test="create-selected"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="select-page"]').trigger('change')
    await wrapper.findAll('select')[1].setValue('new')
    await wrapper.get('[data-test="create-selected"]').trigger('click')
    expect(sent[0]).toMatchObject({
      path: '/libraries/3/new-books',
      body: { items: [{ workId: 'dune' }, { workId: 'front', bookId: 9 }, { workId: 'emma', separate: true }] },
    })
  })

  it('saves corrected details', async () => {
    const wrapper = await mountView()
    const row = wrapper.get('[data-test="bucket-book"]')
    await row.get('button').trigger('click')
    const [, title, authors, series, number] = row.findAll('input')
    await title.setValue('Dune Messiah')
    await authors.setValue('Frank Herbert; Somebody Else')
    await series.setValue('Dune')
    await number.setValue('two')
    await row.get('form').trigger('submit')
    expect(sent).toEqual([])
    await number.setValue('2')
    await row.get('form').trigger('submit')
    expect(sent[0]).toEqual({
      method: 'PATCH',
      path: '/bucket/works/dune',
      body: { title: 'Dune Messiah', authors: ['Frank Herbert', 'Somebody Else'], seriesName: 'Dune', seriesIndex: '2' },
    })
  })
})
