import type { ReadingProgressWrite } from '@bookorbit/types'
import type { FlatReadingProgress } from '@/lib/reading-progress'
import { api, NetworkError } from '@/lib/api'
import { offlineDelete, offlineGet, offlineGetAll, offlinePut } from './offline-db'
import { getOfflineBook } from './offline-books'

/** A position for one file: the last one known on this device, and the write still owed to the server. */
interface StoredProgress {
  fileId: number
  flat: FlatReadingProgress
  pending: ReadingProgressWrite | null
}

export function flatFromWrite(write: ReadingProgressWrite, previous: FlatReadingProgress | null): FlatReadingProgress {
  const now = new Date().toISOString()
  const base: FlatReadingProgress = previous ?? {
    fileId: write.fileId,
    percentage: 0,
    updatedAt: null,
    cfi: null,
    pageNumber: null,
    textUpdatedAt: null,
    positionSeconds: null,
    mediaOverlayFragment: null,
    mediaOverlaySectionIndex: null,
    narrationPercentage: null,
    narrationUpdatedAt: null,
    koboLocationSource: null,
    koboLocationType: null,
    koboLocationValue: null,
    koboContentSourceProgressPercent: null,
    koreaderProgress: null,
  }
  const next: FlatReadingProgress = { ...base, fileId: write.fileId, updatedAt: now }
  if (typeof write.percentage === 'number') next.percentage = write.percentage
  if (write.text) {
    next.cfi = write.text.cfi ?? null
    next.pageNumber = write.text.page ?? null
    next.textUpdatedAt = now
  }
  if (write.kobo) {
    next.koboLocationSource = write.kobo.source ?? null
    next.koboLocationType = write.kobo.type ?? null
    next.koboLocationValue = write.kobo.value ?? null
    next.koboContentSourceProgressPercent = write.kobo.contentPercent ?? null
  }
  if (write.koreader !== undefined) next.koreaderProgress = write.koreader ?? null
  if (write.narration) {
    next.positionSeconds = write.narration.seconds ?? null
    next.mediaOverlayFragment = write.narration.fragment ?? null
    next.mediaOverlaySectionIndex = write.narration.sectionIndex ?? null
    next.narrationUpdatedAt = now
  }
  return next
}

async function stored(fileId: number): Promise<StoredProgress | null> {
  return (await offlineGet<StoredProgress>('progress', fileId).catch(() => undefined)) ?? null
}

/** Keeps the server's position of a kept book, so it opens at the right page without a connection. */
export async function rememberServerProgress(flat: FlatReadingProgress): Promise<void> {
  try {
    if (!(await getOfflineBook(flat.fileId))) return
    const current = await stored(flat.fileId)
    if (current?.pending) return
    await offlinePut<StoredProgress>('progress', flat.fileId, { fileId: flat.fileId, flat, pending: null })
  } catch {
    // The device copy is a convenience; the server stays the record.
  }
}

/** The last position known on this device, for a reader opened without a connection. */
export async function rememberedProgress(fileId: number): Promise<FlatReadingProgress | null> {
  return (await stored(fileId))?.flat ?? null
}

/**
 * Holds a position the server could not take, to be sent when the connection is back. It carries
 * when it was made, so a position another device saved later still wins when it lands.
 */
export async function queueProgressWrite(write: ReadingProgressWrite): Promise<void> {
  const current = await stored(write.fileId)
  const pending: ReadingProgressWrite = { ...write, editedAt: write.editedAt ?? new Date().toISOString() }
  await offlinePut<StoredProgress>('progress', write.fileId, {
    fileId: write.fileId,
    flat: flatFromWrite(pending, current?.flat ?? null),
    pending,
  })
}

let flushing: Promise<number> | null = null

/** Sends every held position to the server. Returns how many were sent; stops quietly while still offline. */
export function flushQueuedProgress(): Promise<number> {
  if (flushing) return flushing
  flushing = (async () => {
    const all = await offlineGetAll<StoredProgress>('progress').catch(() => [] as StoredProgress[])
    const pending = all.filter((entry) => entry.pending)
    if (pending.length === 0) return 0
    try {
      const res = await api('/api/v1/reading-progress', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ writes: pending.map((entry) => entry.pending) }),
      })
      if (!res.ok) return 0
    } catch (reason) {
      if (reason instanceof NetworkError) return 0
      throw reason
    }
    for (const entry of pending) {
      const latest = await stored(entry.fileId)
      // A newer position held while this one was being sent stays for the next flush.
      if (JSON.stringify(latest?.pending) !== JSON.stringify(entry.pending)) continue
      if (await getOfflineBook(entry.fileId)) await offlinePut<StoredProgress>('progress', entry.fileId, { ...entry, pending: null })
      else await offlineDelete('progress', entry.fileId)
    }
    return pending.length
  })().finally(() => {
    flushing = null
  })
  return flushing
}

let installed = false

/** Sends held positions when the device comes back online, and once at startup. */
export function installOfflineProgressSync(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('online', () => void flushQueuedProgress().catch(() => 0))
  setTimeout(() => void flushQueuedProgress().catch(() => 0), 5_000)
}

/**
 * Reads a file's position from the server, and falls back to the one on this device when the
 * server cannot be reached. Positions of kept books are copied to the device as they are read.
 */
export async function loadFileProgressWithOffline(
  fileId: number,
  load: () => Promise<FlatReadingProgress | null>,
): Promise<FlatReadingProgress | null> {
  try {
    const flat = await load()
    if (flat) void rememberServerProgress(flat)
    return flat
  } catch (reason) {
    if (!(reason instanceof NetworkError)) throw reason
    return rememberedProgress(fileId)
  }
}

/** Saves a position, and holds it on this device when the server cannot be reached. */
export async function saveProgressWithOffline(write: ReadingProgressWrite, send: () => Promise<Response>): Promise<Response> {
  try {
    const res = await send()
    if (res.ok) void flushQueuedProgress().catch(() => 0)
    return res
  } catch (reason) {
    if (!(reason instanceof NetworkError)) throw reason
    await queueProgressWrite(write)
    return new Response(null, { status: 202 })
  }
}

/** How many positions are waiting to be sent to the server. */
export async function countQueuedProgress(): Promise<number> {
  const all = await offlineGetAll<StoredProgress>('progress').catch(() => [] as StoredProgress[])
  return all.filter((entry) => entry.pending).length
}
