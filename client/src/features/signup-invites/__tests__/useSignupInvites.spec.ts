import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SignupInviteLink, SignupRequestsResponse } from '@bookorbit/types'

const apiMock = vi.hoisted(() => ({
  getLink: vi.fn<() => Promise<SignupInviteLink>>(),
  resetLink: vi.fn<() => Promise<SignupInviteLink>>(),
  disableLink: vi.fn<() => Promise<void>>(),
  listRequests: vi.fn<() => Promise<SignupRequestsResponse>>(),
  approve: vi.fn<(userId: number) => Promise<void>>(),
  reject: vi.fn<(userId: number) => Promise<void>>(),
}))

vi.mock('../api/signup-invites.api', () => ({ signupInvitesApi: apiMock }))

import { inviteUrl, useSignupInvites } from '../composables/useSignupInvites'

const request = { userId: 5, username: 'reader', name: 'Reader', email: 'r@example.com', requestedAt: '2026-12-18T00:00:00.000Z' }

describe('useSignupInvites', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    apiMock.getLink.mockResolvedValue({ token: 'tok_1234567890abcdef', createdAt: '2026-12-18T00:00:00.000Z' })
    apiMock.listRequests.mockResolvedValue({ items: [request], total: 1 })
  })

  it('builds the join URL from the token', () => {
    expect(inviteUrl('abc', 'https://library.example')).toBe('https://library.example/join/abc')
  })

  it('loads the link and the pending requests', async () => {
    const invites = useSignupInvites()
    await invites.load()
    expect(invites.url.value).toContain('/join/tok_1234567890abcdef')
    expect(invites.requests.value).toEqual([request])
    expect(invites.total.value).toBe(1)
  })

  it('removes a request from the list once it is approved', async () => {
    apiMock.approve.mockResolvedValue(undefined)
    const invites = useSignupInvites()
    await invites.load()
    await expect(invites.decide(5, true)).resolves.toBe(true)
    expect(apiMock.approve).toHaveBeenCalledWith(5)
    expect(invites.requests.value).toEqual([])
    expect(invites.total.value).toBe(0)
  })

  it('keeps the request and shows the error when rejecting fails', async () => {
    apiMock.reject.mockRejectedValue(new Error('Cannot delete the last administrator'))
    const invites = useSignupInvites()
    await invites.load()
    await expect(invites.decide(5, false)).resolves.toBe(false)
    expect(invites.requests.value).toEqual([request])
    expect(invites.error.value).toBe('Cannot delete the last administrator')
  })

  it('clears the URL when the link is turned off', async () => {
    apiMock.disableLink.mockResolvedValue(undefined)
    const invites = useSignupInvites()
    await invites.load()
    await invites.disableLink()
    expect(invites.url.value).toBeNull()
  })
})
