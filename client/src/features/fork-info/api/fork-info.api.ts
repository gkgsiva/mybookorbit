import { api } from '@/lib/api'
import type { ForkInfoResponse } from '@bookorbit/types'

export async function fetchForkInfo(): Promise<ForkInfoResponse> {
  const res = await api('/api/v1/fork-info')
  if (!res.ok) throw new Error('Could not load build information')
  return res.json() as Promise<ForkInfoResponse>
}
