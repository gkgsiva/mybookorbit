import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutoMatchState } from '@bookorbit/types'

import AutoMatchCard from '../AutoMatchCard.vue'

const api = vi.hoisted(() => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>())

vi.mock('@/lib/api', () => ({ api }))

const OFF: AutoMatchState = { enabled: false, checkedAt: null, error: null, recent: [] }
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))

async function mountCard() {
  const wrapper = mount(AutoMatchCard, { props: { libraryId: 3 }, global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } } })
  await flushPromises()
  return wrapper
}

describe('AutoMatchCard', () => {
  beforeEach(() => {
    api.mockReset()
  })

  it('turns the nightly check of this library on', async () => {
    api.mockImplementation((_url, init) => json(init?.method === 'PUT' ? { ...OFF, enabled: true } : OFF))
    const wrapper = await mountCard()
    expect(wrapper.text()).not.toContain('tonight')
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(api).toHaveBeenLastCalledWith(
      '/api/v1/book-sources/libraries/3/auto-match',
      expect.objectContaining({ method: 'PUT', body: '{"enabled":true}' }),
    )
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.text()).toContain('tonight')
  })

  it('lists what was added, what failed and why the last check stopped', async () => {
    const file = { bookId: 1, title: 'Dune', fileName: 'Dune.epub', folder: 'new', at: '2026-12-29T03:00:00Z', error: null }
    const failed = { ...file, bookId: 2, title: 'Emma', fileName: 'Emma.epub', error: 'Broken file' }
    api.mockImplementation(() =>
      json({ enabled: true, checkedAt: '2026-12-29T03:00:00Z', error: 'The bucket could not be listed', recent: [file, failed] }),
    )
    const text = (await mountCard()).text()
    for (const part of ['The bucket could not be listed', 'Dune.epub, added', 'Emma.epub could not be added: Broken file'])
      expect(text).toContain(part)
  })

  it('stays as it was when saving fails', async () => {
    api.mockImplementation((_url, init) => (init?.method === 'PUT' ? json({ message: 'Not allowed' }, 403) : json(OFF)))
    const wrapper = await mountCard()
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false')
    expect(wrapper.get('[role="alert"]').text()).toContain('Not allowed')
  })

  it('is hidden when the server does not say', async () => {
    api.mockImplementation(() => json({}, 500))
    expect((await mountCard()).find('[data-test="auto-match"]').exists()).toBe(false)
  })
})
