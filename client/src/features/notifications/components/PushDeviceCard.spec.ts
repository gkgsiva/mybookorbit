import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { isInstalledApp, isIos } from '@/features/pwa/lib/install-platform'
import { api } from '@/lib/api'
import { forgetPushDevice, onPushOpened, syncPushDevice } from '../lib/push-device'
import PushDeviceCard from './PushDeviceCard.vue'

vi.mock('@/lib/api', () => ({ api: vi.fn<typeof fetch>() }))
vi.mock('@/features/pwa/lib/install-platform', () => ({ isIos: vi.fn<() => boolean>(), isInstalledApp: vi.fn<() => boolean>() }))

const KEY = 'AQID'
const keyBytes = (...bytes: number[]) => new Uint8Array(bytes).buffer

interface FakeSubscription {
  endpoint: string
  options: { applicationServerKey: ArrayBuffer }
  toJSON(): { endpoint: string; keys: Record<string, string> }
  unsubscribe(): Promise<boolean>
}

/** A browser that keeps one subscription, as the real one does. */
function fakeBrowser() {
  const browser = {
    permission: 'default' as NotificationPermission,
    answer: 'granted' as NotificationPermission,
    current: null as FakeSubscription | null,
    subscribed: 0,
  }
  function subscription(key: ArrayBuffer): FakeSubscription {
    return {
      endpoint: `https://push.example/${(browser.subscribed += 1)}`,
      options: { applicationServerKey: key },
      toJSON() {
        return { endpoint: this.endpoint, keys: { p256dh: 'p', auth: 'a' } }
      },
      unsubscribe: async () => {
        browser.current = null
        return true
      },
    }
  }
  const pushManager = {
    getSubscription: async () => browser.current,
    subscribe: async (options: { applicationServerKey: Uint8Array }) =>
      (browser.current = subscription(new Uint8Array(options.applicationServerKey).buffer)),
  }
  const target = Object.assign(new EventTarget(), { ready: Promise.resolve({ pushManager }) })
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', {
    get permission() {
      return browser.permission
    },
    requestPermission: async () => (browser.permission = browser.answer),
  })
  Object.defineProperty(navigator, 'serviceWorker', { value: target, configurable: true })
  return { browser, target, subscription }
}

const calls = () => vi.mocked(api).mock.calls.map(([url, init]) => `${init?.method} ${String(url).replace('/api/v1/push/', '')}`)

async function mountCard() {
  const wrapper = mount(PushDeviceCard)
  await flushPromises()
  return wrapper
}

describe('PushDeviceCard', () => {
  beforeEach(() => {
    vi.mocked(isIos).mockReturnValue(false)
    vi.mocked(isInstalledApp).mockReturnValue(false)
    vi.mocked(api)
      .mockReset()
      .mockImplementation(async () => new Response(JSON.stringify({ publicKey: KEY })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'serviceWorker')
  })

  it('turns notifications on, tests them and turns them off', async () => {
    const { browser } = fakeBrowser()
    const wrapper = await mountCard()
    const toggle = wrapper.get('[role="switch"]')
    expect(toggle.attributes('aria-checked')).toBe('false')

    await toggle.trigger('click')
    await flushPromises()
    expect(toggle.attributes('aria-checked')).toBe('true')
    expect(JSON.parse(String(vi.mocked(api).mock.calls[1]?.[1]?.body))).toEqual({ endpoint: 'https://push.example/1', p256dh: 'p', auth: 'a' })

    await wrapper.get('button:not([role])').trigger('click')
    await flushPromises()
    await toggle.trigger('click')
    await flushPromises()
    expect(toggle.attributes('aria-checked')).toBe('false')
    expect(browser.current).toBeNull()
    expect(calls()).toEqual(['GET key', 'PUT subscription', 'POST test', 'DELETE subscription'])
  })

  it('stays off when the server does not take the device', async () => {
    const { browser } = fakeBrowser()
    vi.mocked(api)
      .mockResolvedValueOnce(new Response(JSON.stringify({ publicKey: KEY })))
      .mockResolvedValueOnce(new Response('', { status: 500 }))
    const wrapper = await mountCard()
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false')
    expect(browser.current).toBeNull()
  })

  it('says why it cannot be turned on', async () => {
    expect((await mountCard()).text()).toContain('iOS 16.4')

    vi.mocked(isIos).mockReturnValue(true)
    const inBrowser = await mountCard()
    expect(inBrowser.text()).toContain('Home Screen')
    expect(inBrowser.find('[data-testid="install-app"]').exists()).toBe(true)

    vi.mocked(isIos).mockReturnValue(false)
    const { browser } = fakeBrowser()
    browser.answer = 'denied'
    const wrapper = await mountCard()
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('blocked')
    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
    expect(calls()).toEqual([])
  })
})

describe('push device', () => {
  beforeEach(() => {
    vi.mocked(api)
      .mockReset()
      .mockImplementation(async () => new Response(JSON.stringify({ publicKey: KEY })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'serviceWorker')
  })

  it('renews a device that is on, and signs up again when the server key changed', async () => {
    const { browser, subscription } = fakeBrowser()
    await syncPushDevice()
    browser.permission = 'granted'
    await syncPushDevice()
    expect(calls()).toEqual([])

    browser.current = subscription(keyBytes(1, 2, 3))
    await syncPushDevice()
    expect(browser.current?.endpoint).toBe('https://push.example/1')
    browser.current = subscription(keyBytes(9, 9, 9))
    await syncPushDevice()
    expect(browser.current?.endpoint).toBe('https://push.example/3')
    expect(calls()).toEqual(['GET key', 'PUT subscription', 'GET key', 'PUT subscription'])
  })

  it('goes quiet on signing out, even when the server cannot be told', async () => {
    const { browser, subscription } = fakeBrowser()
    browser.current = subscription(keyBytes(1, 2, 3))
    vi.mocked(api).mockRejectedValue(new Error('offline'))
    await forgetPushDevice()
    expect(browser.current).toBeNull()
  })

  it('opens what was tapped, inside the app only', () => {
    const { target } = fakeBrowser()
    const open = vi.fn<(path: string) => void>()
    const stop = onPushOpened(open)
    const send = (data: unknown) => target.dispatchEvent(new MessageEvent('message', { data }))
    send({ type: 'bookorbit:open', path: '/collection/4' })
    send({ type: 'bookorbit:open', path: 'https://evil.example' })
    send({ type: 'other', path: '/x' })
    stop()
    send({ type: 'bookorbit:open', path: '/book/1' })
    expect(open.mock.calls).toEqual([['/collection/4']])
  })
})
