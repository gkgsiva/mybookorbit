import { api, fetchWithAuthProxyRecovery } from '@/lib/api'
import type { SignupInviteCheck, SignupInviteLink, SignupJoinResponse, SignupRequestsResponse } from '@bookorbit/types'

const BASE = '/api/v1/signup-invites'

export class SignupInviteError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function read<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string | string[] }
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message
    throw new SignupInviteError(res.status, message ?? fallback)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export interface JoinPayload {
  token: string
  username: string
  name: string
  email: string
  password: string
}

export const signupInvitesApi = {
  async getLink(): Promise<SignupInviteLink> {
    return read(await api(`${BASE}/link`), 'Could not load the invite link')
  },
  async resetLink(): Promise<SignupInviteLink> {
    return read(await api(`${BASE}/link`, { method: 'POST' }), 'Could not create the invite link')
  },
  async disableLink(): Promise<void> {
    return read(await api(`${BASE}/link`, { method: 'DELETE' }), 'Could not turn off the invite link')
  },
  async listRequests(): Promise<SignupRequestsResponse> {
    return read(await api(`${BASE}/requests`), 'Could not load signup requests')
  },
  async approve(userId: number): Promise<void> {
    return read(await api(`${BASE}/requests/${userId}/approve`, { method: 'POST' }), 'Could not approve the request')
  },
  async reject(userId: number): Promise<void> {
    return read(await api(`${BASE}/requests/${userId}`, { method: 'DELETE' }), 'Could not reject the request')
  },
  async check(token: string): Promise<SignupInviteCheck> {
    const res = await fetchWithAuthProxyRecovery(`${BASE}/check/${encodeURIComponent(token)}`, { credentials: 'include' })
    return read(res, 'Could not check the invite link')
  },
  async join(payload: JoinPayload): Promise<SignupJoinResponse> {
    const res = await fetchWithAuthProxyRecovery(`${BASE}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    })
    return read(res, 'Could not send the request')
  },
}
