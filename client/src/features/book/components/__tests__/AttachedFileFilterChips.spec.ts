import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import AttachedFileFilterChips from '../AttachedFileFilterChips.vue'

describe('AttachedFileFilterChips', () => {
  it('exposes all three choices and emits the selected availability', async () => {
    const wrapper = mount(AttachedFileFilterChips, { props: { selection: 'all' } })
    const buttons = wrapper.findAll('button')

    expect(buttons.map((button) => button.text())).toEqual(['All Books', 'With Files', 'Without Files'])
    expect(buttons[0]?.attributes('aria-pressed')).toBe('true')

    await buttons[1]?.trigger('click')

    expect(wrapper.emitted('select')).toEqual([['withFiles']])
  })
})
