import type { PushKeyResponse } from '@bookorbit/types'
import { isInstalledApp, isIos } from '@/features/pwa/lib/install-platform'
import { api } from '@/lib/api'

export type PushDeviceState = 'unsupported' | 'needsInstall' | 'blocked' | 'off' | 'on'

/** The service worker is registered after the first page has loaded, and never in development. */
const WORKER_WAIT_MS = 5_000
const SIGN_OUT_WAIT_MS = 3_000

const later = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))

function supportsPush(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function worker(waitMs = WORKER_WAIT_MS): Promise<ServiceWorkerRegistration | null> {
  return Promise.race([navigator.serviceWorker.ready, later(waitMs)])
}

export async function readPushDevice(): Promise<PushDeviceState> {
  if (isIos() && !isInstalledApp()) return 'needsInstall'
  if (!supportsPush()) return 'unsupported'
  const registration = await worker()
  if (!registration) return 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  return Notification.permission === 'granted' && (await registration.pushManager.getSubscription()) ? 'on' : 'off'
}

function bytesOf(base64url: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))
}

function hasKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const current = subscription.options.applicationServerKey
  if (!current) return true
  const bytes = new Uint8Array(current)
  return bytes.length === key.length && bytes.every((byte, index) => byte === key[index])
}

async function request(path: string, method: string, body?: object): Promise<Response> {
  const res = await api(`/api/v1/push/${path}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) throw new Error(`push/${path} answered ${res.status}`)
  return res
}

/** Signs the device up, or renews what the server knows of it. A subscription made for another server key is replaced. */
async function register(registration: ServiceWorkerRegistration): Promise<void> {
  const { publicKey }: PushKeyResponse = await (await request('key', 'GET')).json()
  const key = bytesOf(publicKey)
  let subscription = await registration.pushManager.getSubscription()
  if (subscription && !hasKey(subscription, key)) {
    await subscription.unsubscribe()
    subscription = null
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const { endpoint, keys } = subscription.toJSON()
  await request('subscription', 'PUT', { endpoint, p256dh: keys?.p256dh, auth: keys?.auth })
}

export async function enablePushDevice(): Promise<PushDeviceState> {
  // First of all, because Safari only asks directly after a tap.
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'blocked' : 'off'
  const registration = await worker()
  if (!registration) return 'unsupported'
  try {
    await register(registration)
  } catch (reason) {
    // A device the server does not know must not look signed up.
    await (await registration.pushManager.getSubscription())?.unsubscribe().catch(() => false)
    throw reason
  }
  return 'on'
}

/** The push service refuses messages for a device that unsubscribed, so it goes quiet even when the server is not told. */
export async function disablePushDevice(): Promise<void> {
  if (!supportsPush()) return
  const registration = await worker(SIGN_OUT_WAIT_MS)
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return
  const { endpoint } = subscription
  await subscription.unsubscribe()
  await request('subscription', 'DELETE', { endpoint }).catch(() => undefined)
}

/** On signing out, so the next person on this device does not see this account's books. Never holds up the sign-out for long. */
export async function forgetPushDevice(): Promise<void> {
  await Promise.race([disablePushDevice().catch(() => undefined), later(SIGN_OUT_WAIT_MS)])
}

export async function sendPushTest(): Promise<void> {
  const subscription = await (await worker())?.pushManager.getSubscription()
  if (!subscription) throw new Error('This device is not signed up')
  await request('test', 'POST', { endpoint: subscription.endpoint })
}

/** Keeps a device that has notifications on known to the server, under the account that uses it now. */
export async function syncPushDevice(): Promise<void> {
  try {
    if (!supportsPush() || Notification.permission !== 'granted') return
    const registration = await worker()
    if (await registration?.pushManager.getSubscription()) await register(registration!)
  } catch {
    // The next time the app opens tries again.
  }
}

/** Follows taps on notifications while the app is open. Returns how to stop. */
export function onPushOpened(open: (path: string) => void): () => void {
  if (!('serviceWorker' in navigator)) return () => undefined
  const listener = ({ data }: MessageEvent<{ type?: unknown; path?: unknown } | null>) => {
    if (data?.type === 'bookorbit:open' && typeof data.path === 'string' && data.path.startsWith('/')) open(data.path)
  }
  navigator.serviceWorker.addEventListener('message', listener)
  return () => navigator.serviceWorker.removeEventListener('message', listener)
}
