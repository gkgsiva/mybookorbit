import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission } from '@bookorbit/types'

const permissions = vi.hoisted(() => ({ held: [] as string[] }))
const api = vi.hoisted(() => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>())

vi.mock('@/lib/api', () => ({ api }))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (name: string) => permissions.held.includes(name) }),
}))

const FILE = { key: 'old/Dune.epub', name: 'Dune.epub', folder: 'old', sizeBytes: 2048, score: 100 }
let answers: Record<string, unknown>

async function mountPanel() {
  vi.resetModules()
  const { default: GetBookPanel } = await import('../GetBookPanel.vue')
  const wrapper = mount(GetBookPanel, { props: { bookId: 5, title: 'Dune (Deluxe)', authors: ['Frank Herbert'] } })
  await flushPromises()
  return wrapper
}

describe('GetBookPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    permissions.held = [Permission.ManageLibraries, Permission.LibraryUpload]
    answers = {
      'GET ': { bucketEnabled: true, serverEnabled: false, ircEnabled: false, mamEnabled: false, scurryUrl: 'http://nas:3000' },
      'GET /books/5/suggestions?store=bucket': [FILE],
      'POST /books/5/bucket-file': { state: 'waiting', error: null },
      'GET /books/5/bucket-file': { state: 'waiting', error: null },
    }
    api.mockImplementation(async (url, init) => Response.json(answers[`${init?.method ?? 'GET'} ${url.replace('/api/v1/book-sources', '')}`]))
  })

  afterEach(() => {
    vi.useRealTimers()
    api.mockReset()
  })

  it('stays away, without asking the server, for people who may not use it', async () => {
    permissions.held = [Permission.LibraryUpload]
    const wrapper = await mountPanel()
    expect(wrapper.find('[data-test="get-book-panel"]').exists()).toBe(false)
    expect(api).not.toHaveBeenCalled()
  })

  it('offers only what the server has, and searches scurry for author and title', async () => {
    const wrapper = await mountPanel()
    expect(wrapper.find('[data-test="irc-toggle"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="scurry-link"]').attributes('href')).toBe('http://nas:3000/?q=Frank%20Herbert%20Dune')
  })

  it('copies the chosen file and says when it is there', async () => {
    const wrapper = await mountPanel()
    await wrapper.get('[data-test="bucket-toggle"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="bucket-file-picker"] li button').trigger('click')
    await flushPromises()
    expect(JSON.parse(api.mock.calls.find(([, init]) => init?.method === 'POST')![1]!.body as string)).toEqual({ key: FILE.key, store: 'bucket' })
    expect(wrapper.emitted('added')).toBeUndefined()

    await vi.advanceTimersByTimeAsync(2000)
    expect(wrapper.emitted('added')).toBeUndefined()
    answers['GET /books/5/bucket-file'] = { state: 'done', error: null }
    await vi.advanceTimersByTimeAsync(2000)
    expect(wrapper.emitted('added')).toHaveLength(1)
  })

  it('browses the server and copies the file picked there', async () => {
    answers['GET '] = { bucketEnabled: false, serverEnabled: true, ircEnabled: false, mamEnabled: false, scurryUrl: null }
    answers['GET /books/5/suggestions?store=server'] = []
    answers['GET /bucket/folder?prefix=&store=server'] = { folders: [], files: [{ ...FILE, key: 'Dune.epub', folder: '' }], truncated: false }
    const wrapper = await mountPanel()
    expect(wrapper.find('[data-test="bucket-toggle"]').exists()).toBe(false)
    await wrapper.get('[data-test="server-toggle"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="bucket-file-picker"] button[aria-expanded]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="bucket-file-picker"] li button').trigger('click')
    await flushPromises()
    expect(JSON.parse(api.mock.calls.find(([, init]) => init?.method === 'POST')![1]!.body as string)).toEqual({ key: 'Dune.epub', store: 'server' })
  })

  it('shows why a file was refused', async () => {
    answers['POST /books/5/bucket-file'] = { state: 'error', error: 'already attached' }
    const wrapper = await mountPanel()
    await wrapper.get('[data-test="bucket-toggle"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="bucket-file-picker"] li button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('already attached')
  })
})
