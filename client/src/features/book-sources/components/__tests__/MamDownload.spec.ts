import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MamDownload, MamTorrent } from '@bookorbit/types'

const api = vi.hoisted(() => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>())

vi.mock('@/lib/api', () => ({ api }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }))

const TORRENT: MamTorrent = {
  id: 11,
  title: 'Dune',
  authors: ['Frank Herbert'],
  series: 'Dune #1',
  category: 'Ebooks - Science Fiction',
  formats: ['epub'],
  sizeBytes: 2048,
  language: 'ENG',
  seeders: 4,
  freeleech: true,
  vip: false,
  snatched: false,
}
const ACCOUNT = { username: 'siva', ratio: '2.1', bonusPoints: 1200, wedges: 2, unsatisfied: 4, unsatisfiedLimit: 50 }
const download = (more: Partial<MamDownload> = {}): MamDownload => ({
  title: 'Dune',
  state: 'downloading',
  percent: 40,
  seeders: 4,
  files: [],
  error: null,
  helperQuiet: false,
  ...more,
})
const search = (more: object) => ({ id: 's1', state: 'waiting', results: [], account: null, error: null, helperQuiet: false, ...more })

let answers: Record<string, unknown>
const body = (method: string, path: string) => {
  const call = api.mock.calls.filter(([url, init]) => url.endsWith(path) && init?.method === method).at(-1)
  return call ? JSON.parse(call[1]!.body as string) : undefined
}

async function mountPanel() {
  vi.resetModules()
  const { default: GetBookPanel } = await import('../GetBookPanel.vue')
  const wrapper = mount(GetBookPanel, { props: { bookId: 5, title: 'Dune', authors: ['Frank Herbert'] } })
  await flushPromises()
  return wrapper
}

describe('MyAnonamouse in GetBookPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    answers = {
      'GET ': { bucketEnabled: false, ircEnabled: false, mamEnabled: true, scurryUrl: null },
      'GET /books/5/mam/download': { download: null },
      'POST /books/5/mam/searches': search({}),
      'GET /books/5/mam/searches/s1': search({ state: 'done', results: [TORRENT], account: ACCOUNT }),
      'POST /books/5/mam/download': { download: download({ state: 'waiting' }) },
    }
    api.mockImplementation(async (url, init) => {
      const answer = answers[`${init?.method ?? 'GET'} ${url.replace('/api/v1/book-sources', '')}`]
      return answer === undefined ? new Response(null, { status: 204 }) : Response.json(answer)
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    api.mockReset()
  })

  it('searches, downloads with a wedge, and says when the file is there', async () => {
    const wrapper = await mountPanel()
    await wrapper.get('[data-test="mam-toggle"]').trigger('click')
    await wrapper.get('[data-test="mam-panel"] form').trigger('submit')
    await flushPromises()
    expect(body('POST', '/searches')).toEqual({ query: 'Frank Herbert Dune' })
    await vi.advanceTimersByTimeAsync(2000)
    const panel = wrapper.get('[data-test="mam-panel"]')
    for (const text of ['Dune #1', 'EPUB', 'Freeleech', '4 seeders']) expect(panel.text()).toContain(text)
    expect(wrapper.get('[data-test="mam-account"]').text()).toContain('4 of 50 allowed torrents')

    await wrapper.get('[data-test="mam-wedge"]').setValue(true)
    await panel.get('li button').trigger('click')
    await flushPromises()
    expect(body('POST', '/download')).toEqual({ searchId: 's1', torrentId: 11, useWedge: true })
    expect(wrapper.find('[data-test="mam-panel"]').exists()).toBe(false)

    answers['GET /books/5/mam/download'] = { download: download() }
    await vi.advanceTimersByTimeAsync(2000)
    expect(wrapper.get('[data-test="mam-status"]').text()).toContain('40%')
    expect(wrapper.emitted('added')).toBeUndefined()
    answers['GET /books/5/mam/download'] = { download: null }
    await vi.advanceTimersByTimeAsync(2000)
    expect(wrapper.emitted('added')).toHaveLength(1)
    expect(wrapper.find('[data-test="mam-download"]').exists()).toBe(false)
  })

  it('shows a download that was started before, and lets the file be chosen', async () => {
    const files = [
      { path: 'Dune/One.epub', sizeBytes: 1 },
      { path: 'Dune/Two.epub', sizeBytes: 1 },
    ]
    answers['GET /books/5/mam/download'] = { download: download({ state: 'choose', files }) }
    const wrapper = await mountPanel()
    const choices = wrapper.findAll('[data-test="mam-download"] li')
    expect(choices.map((choice) => choice.text())).toEqual([expect.stringContaining('One.epub'), expect.stringContaining('Two.epub')])
    await choices[1]!.get('button').trigger('click')
    await flushPromises()
    expect(body('POST', '/file')).toEqual({ path: 'Dune/Two.epub' })
    expect(wrapper.findAll('[data-test="mam-download"] li')).toHaveLength(0)
  })

  it('stops waiting without taking that for a finished download', async () => {
    answers['GET /books/5/mam/download'] = { download: download() }
    const wrapper = await mountPanel()
    await wrapper.get('[data-test="mam-stop"]').trigger('click')
    await vi.advanceTimersByTimeAsync(4000)
    expect(api.mock.calls.at(-1)![1]?.method).toBe('DELETE')
    expect(wrapper.find('[data-test="mam-download"]').exists()).toBe(false)
    expect(wrapper.emitted('added')).toBeUndefined()
  })

  it('keeps a failure on screen, and says when the helper is silent', async () => {
    answers['GET /books/5/mam/download'] = { download: download({ state: 'error', error: 'no ebook' }) }
    const wrapper = await mountPanel()
    expect(wrapper.get('[data-test="mam-status"]').text()).toContain('no ebook')
    const calls = api.mock.calls.length
    await vi.advanceTimersByTimeAsync(6000)
    expect(api.mock.calls).toHaveLength(calls)

    answers['GET /books/5/mam/searches/s1'] = search({ state: 'error', error: 'refused', helperQuiet: true })
    await wrapper.get('[data-test="mam-toggle"]').trigger('click')
    await wrapper.get('[data-test="mam-panel"] form').trigger('submit')
    await vi.advanceTimersByTimeAsync(2000)
    expect(wrapper.get('[data-test="mam-panel"]').text()).toContain('refused')
    expect(wrapper.get('[data-test="mam-panel"]').text()).toContain('helper on your server is not answering')
  })
})
