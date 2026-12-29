import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import UserManualView from '../UserManualView.vue'

vi.mock('vue-router', () => ({ useRoute: () => ({ hash: '' }) }))

function mountManual() {
  return mount(UserManualView, { global: { plugins: [i18n], stubs: { PageTitleRow: true } } })
}

describe('UserManualView', () => {
  it('lists every section in the contents', () => {
    const wrapper = mountManual()
    const targets = wrapper.findAll('nav a').map((link) => link.attributes('href'))

    expect(targets.length).toBeGreaterThan(5)
    expect(targets).toEqual(wrapper.findAll('section').map((section) => `#${section.attributes('id')}`))
  })

  it('narrows the manual to what is searched', async () => {
    const wrapper = mountManual()
    const all = wrapper.findAll('section').length

    await wrapper.get('input').setValue('sleep timer')
    expect(wrapper.findAll('section').length).toBeGreaterThan(0)
    expect(wrapper.findAll('section').length).toBeLessThan(all)

    await wrapper.get('input').setValue('zebra crossing')
    expect(wrapper.findAll('section')).toHaveLength(0)
    expect(wrapper.get('[role=status]').text()).toContain('Nothing in the manual matches')
  })
})
