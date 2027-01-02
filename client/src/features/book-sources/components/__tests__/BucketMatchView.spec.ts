import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BucketMatchRun } from '@bookorbit/types'

const api = vi.hoisted(() => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>())

vi.mock('@/lib/api', () => ({ api }))
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: '3' } }) }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }))
vi.mock('@/features/library/composables/useLibraries', () => ({ useLibraries: () => ({ libraries: { value: [{ id: 3, name: 'Novels' }] } }) }))

import BucketMatchView from '../../views/BucketMatchView.vue'

const IDLE: BucketMatchRun = { running: false, checking: false, total: 0, processed: 0, failed: 0, error: null }
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)))
let run: BucketMatchRun

async function pressMatchAll() {
  const wrapper = mount(BucketMatchView, { global: { stubs: { RouterLink: true, AutoMatchCard: true } } })
  await flushPromises()
  run = { ...IDLE, running: true, checking: true, total: 4, processed: 1 }
  await wrapper.get('[data-test="match-all"]').trigger('click')
  await flushPromises()
  return wrapper
}

async function nextPoll(status: BucketMatchRun) {
  run = status
  await vi.advanceTimersByTimeAsync(2000)
  await flushPromises()
}

describe('BucketMatchView', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    run = IDLE
    api.mockImplementation((url) => {
      if (url.endsWith('/match')) return json(run)
      if (url.includes('/books')) return json({ page: 1, size: 25, total: 0, items: [] })
      return json({ bucketEnabled: true, serverEnabled: false, ircEnabled: false, mamEnabled: false, scurryUrl: null })
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the check, then the copies, then the result', async () => {
    const wrapper = await pressMatchAll()
    expect(wrapper.text()).toContain('Checking files: 1 of 4')
    await nextPoll({ ...IDLE, running: true, total: 2, processed: 1 })
    expect(wrapper.text()).toContain('Copied 1 of 2')
    await nextPoll({ ...IDLE, total: 2, processed: 2 })
    expect(wrapper.text()).toContain('Added files to 2 books.')
    expect(wrapper.text()).not.toContain('No clear matches found')
  })

  it('says when nothing was found or the check failed', async () => {
    const wrapper = await pressMatchAll()
    await nextPoll(IDLE)
    expect(wrapper.text()).toContain('No clear matches found')

    const failed = await pressMatchAll()
    await nextPoll({ ...IDLE, error: 'The bucket could not be listed' })
    expect(failed.get('[role="alert"]').text()).toBe('The bucket could not be listed')
  })
})
