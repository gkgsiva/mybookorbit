import { computed, ref } from 'vue'
import type { SignupInviteLink, SignupRequest } from '@bookorbit/types'

import { signupInvitesApi } from '../api/signup-invites.api'

export function inviteUrl(token: string, origin = window.location.origin): string {
  return `${origin}/join/${token}`
}

export function useSignupInvites() {
  const link = ref<SignupInviteLink | null>(null)
  const requests = ref<SignupRequest[]>([])
  const total = ref(0)
  const busy = ref(false)
  const busyUserId = ref<number | null>(null)
  const error = ref<string | null>(null)

  const url = computed(() => (link.value?.token ? inviteUrl(link.value.token) : null))

  async function run<T>(work: () => Promise<T>): Promise<T | undefined> {
    error.value = null
    try {
      return await work()
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Something went wrong'
      return undefined
    }
  }

  async function load(): Promise<void> {
    await run(async () => {
      const [nextLink, page] = await Promise.all([signupInvitesApi.getLink(), signupInvitesApi.listRequests()])
      link.value = nextLink
      requests.value = page.items
      total.value = page.total
    })
  }

  async function withBusy(work: () => Promise<void>): Promise<void> {
    busy.value = true
    try {
      await run(work)
    } finally {
      busy.value = false
    }
  }

  function resetLink(): Promise<void> {
    return withBusy(async () => {
      link.value = await signupInvitesApi.resetLink()
    })
  }

  function disableLink(): Promise<void> {
    return withBusy(async () => {
      await signupInvitesApi.disableLink()
      link.value = { token: null, createdAt: null }
    })
  }

  async function decide(userId: number, approve: boolean): Promise<boolean> {
    busyUserId.value = userId
    try {
      const done = await run(async () => {
        await (approve ? signupInvitesApi.approve(userId) : signupInvitesApi.reject(userId))
        return true
      })
      if (!done) return false
      requests.value = requests.value.filter((request) => request.userId !== userId)
      total.value = Math.max(0, total.value - 1)
      return true
    } finally {
      busyUserId.value = null
    }
  }

  return { link, url, requests, total, busy, busyUserId, error, load, resetLink, disableLink, decide }
}
