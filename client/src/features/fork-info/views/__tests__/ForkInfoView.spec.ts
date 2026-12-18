import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { ForkInfoResponse } from '@bookorbit/types'
import ForkInfoView from '../ForkInfoView.vue'

const info: ForkInfoResponse = {
  forkVersion: '0.6.0',
  base: { name: 'BookOrbit', version: 'v3.13.0', commit: 'c79c0a5', url: 'https://example.test/v3.13.0' },
  repository: 'https://github.com/gkgsiva/mybookorbit',
  deployment: { commit: 'abcdef1234567', release: 'v42', deployedAt: null },
  releases: [{ version: '0.6.0', date: '2026-12-17', title: 'Matching fixes', pulls: [13, 14], changes: ['Best match badge'] }],
}

vi.mock('../../api/fork-info.api', () => ({ fetchForkInfo: vi.fn<() => Promise<ForkInfoResponse>>(() => Promise.resolve(info)) }))

describe('ForkInfoView', () => {
  it('shows the fork version, the base release, the deployed commit and the changelog', async () => {
    const wrapper = mount(ForkInfoView, { global: { stubs: { PageTitleRow: true } } })
    await flushPromises()
    expect(wrapper.get('[data-testid="fork-version"]').text()).toBe('0.6.0')
    expect(wrapper.text()).toContain('BookOrbit v3.13.0')
    expect(wrapper.text()).toContain('abcdef1')
    expect(wrapper.text()).toContain('v42')
    expect(wrapper.text()).toContain('Best match badge')
    expect(wrapper.find('a[href="https://github.com/gkgsiva/mybookorbit/pull/14"]').exists()).toBe(true)
  })
})
