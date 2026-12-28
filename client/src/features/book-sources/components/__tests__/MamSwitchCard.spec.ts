import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useBookSources } from '../../composables/useBookSources'
import MamSwitchCard from '../MamSwitchCard.vue'

const api = vi.hoisted(() => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>())

vi.mock('@/lib/api', () => ({ api }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }))

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))

async function mountCard() {
  const wrapper = mount(MamSwitchCard)
  await flushPromises()
  return wrapper
}

describe('MamSwitchCard', () => {
  beforeEach(() => {
    api.mockReset()
  })

  it('turns MyAnonamouse on, and open books learn about it', async () => {
    let enabled = false
    api.mockImplementation((url, init) => {
      if (init?.method === 'PUT') enabled = (JSON.parse(init.body as string) as { enabled: boolean }).enabled
      return url.endsWith('/mam')
        ? json({ available: true, enabled })
        : json({ bucketEnabled: true, ircEnabled: false, mamEnabled: enabled, scurryUrl: null })
    })
    const { sources, ensureSources } = useBookSources()
    await ensureSources()
    expect(sources.value?.mamEnabled).toBe(false)

    const toggle = (await mountCard()).get('[role="switch"]')
    expect(toggle.attributes('aria-checked')).toBe('false')
    await toggle.trigger('click')
    await flushPromises()
    expect(toggle.attributes('aria-checked')).toBe('true')
    await ensureSources()
    expect(sources.value?.mamEnabled).toBe(true)
  })

  it('stays as it was when saving fails, and says why', async () => {
    api.mockImplementation((_url, init) =>
      init?.method === 'PUT' ? json({ message: 'No storage' }, 503) : json({ available: true, enabled: false }),
    )
    const wrapper = await mountCard()
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false')
    expect(wrapper.get('[role="alert"]').text()).toContain('No storage')
  })

  it.each([
    ['without S3 storage', () => json({ available: false, enabled: false })],
    ['when the server does not say', () => json({}, 500)],
  ])('is hidden %s', async (_when, answer) => {
    api.mockImplementation(answer)
    expect((await mountCard()).find('[data-test="mam-switch"]').exists()).toBe(false)
  })
})
