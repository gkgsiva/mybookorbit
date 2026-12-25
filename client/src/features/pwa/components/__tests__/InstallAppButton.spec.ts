import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import InstallAppButton from '../InstallAppButton.vue'
import { _resetInstallPromptForTest } from '../../composables/useInstallPrompt'
import { isInstalledApp, isIos } from '../../lib/install-platform'

vi.mock('../../lib/install-platform', () => ({ isIos: vi.fn<() => boolean>(() => false), isInstalledApp: vi.fn<() => boolean>(() => false) }))

describe('InstallAppButton', () => {
  afterEach(() => {
    _resetInstallPromptForTest()
    vi.mocked(isIos).mockReturnValue(false)
    vi.mocked(isInstalledApp).mockReturnValue(false)
  })

  it('shows only once the browser offers installation, and starts it', async () => {
    const wrapper = mount(InstallAppButton)
    expect(wrapper.find('[data-testid="install-app"]').exists()).toBe(false)
    const prompt = vi.fn<() => Promise<void>>(() => Promise.resolve())
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) }),
    )
    await flushPromises()
    await wrapper.get('[data-testid="install-app"]').trigger('click')
    await flushPromises()
    expect(prompt).toHaveBeenCalledOnce()
    expect(wrapper.find('[data-testid="install-app"]').exists()).toBe(false)
  })

  it('explains the manual steps on iPhone, but not inside the installed app', async () => {
    vi.mocked(isIos).mockReturnValue(true)
    const wrapper = mount(InstallAppButton, { attachTo: document.body })
    await wrapper.get('[data-testid="install-app"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('Choose Add to Home Screen')
    wrapper.unmount()

    vi.mocked(isInstalledApp).mockReturnValue(true)
    expect(mount(InstallAppButton).find('[data-testid="install-app"]').exists()).toBe(false)
  })
})
