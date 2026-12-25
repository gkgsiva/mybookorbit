import { READING_PROGRESS_MAX_WRITES, type ReadingProgressWrite } from '@bookorbit/types'
import type { FlatReadingProgress } from '@/lib/reading-progress'
import { api, isServerUnavailableStatus, NetworkError } from '@/lib/api'
import { offlineDelete, offlineGet, offlineGetAll, offlinePut } from './offline-db'
import { getOfflineBook } from './offline-books'
import { offlineOwner, ownedKey, ownerPrefix } from './offline-owner'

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
  const owner = offlineOwner()
  if (owner === null) return null
  return (await offlineGet<StoredProgress>('progress', ownedKey(owner, fileId)).catch(() => undefined)) ?? null
}

async function store(entry: StoredProgress): Promise<void> {
  const owner = offlineOwner()
  if (owner !== null) await offlinePut<StoredProgress>('progress', ownedKey(owner, entry.fileId), entry)
}

async function storedAll(): Promise<StoredProgress[]> {
  const owner = offlineOwner()
  if (owner === null) return []
  return offlineGetAll<StoredProgress>('progress', ownerPrefix(owner)).catch(() => [])
}

/** Keeps the server's position of a kept book, so it opens at the right page without a connection. */
export async function rememberServerProgress(flat: FlatReadingProgress): Promise<void> {
  try {
    if (!(await getOfflineBook(flat.fileId))) return
    const current = await stored(flat.fileId)
    if (current?.pending) return
    await store({ fileId: flat.fileId, flat, pending: null })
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
  await store({
    fileId: write.fileId,
    flat: flatFromWrite(pending, current?.flat ?? null),
    pending,
  })
}

type SendOutcome = 'sent' | 'rejected' | 'unavailable'

async function sendWrites(entries: StoredProgress[]): Promise<SendOutcome> {
  try {
    const res = await api('/api/v1/reading-progress', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: entries.map((entry) => entry.pending) }),
    })
    if (res.ok) return 'sent'
    return res.status === 400 || res.status === 404 ? 'rejected' : 'unavailable'
  } catch (reason) {
    if (reason instanceof NetworkError) return 'unavailable'
    throw reason
  }
}

/** Marks a position as no longer owed. A newer one held while this one was being sent stays for the next flush. */
async function settle(owner: number, entry: StoredProgress): Promise<void> {
  if (offlineOwner() !== owner) return
  const latest = await stored(entry.fileId)
  if (JSON.stringify(latest?.pending) !== JSON.stringify(entry.pending)) return
  if (await getOfflineBook(entry.fileId)) await store({ ...entry, pending: null })
  else await offlineDelete('progress', ownedKey(owner, entry.fileId))
}

/**
 * The server refuses a whole batch when one file in it is gone, so a refused batch is sent again one
 * by one, and only a position refused alone is given up. Null when the server cannot take any now.
 */
async function flushBatch(owner: number, entries: StoredProgress[]): Promise<number | null> {
  if (offlineOwner() !== owner) return null
  const outcome = await sendWrites(entries)
  if (outcome === 'unavailable') return null
  if (outcome === 'rejected' && entries.length > 1) {
    let sent = 0
    for (const entry of entries) {
      const count = await flushBatch(owner, [entry])
      if (count === null) return null
      sent += count
    }
    return sent
  }
  for (const entry of entries) await settle(owner, entry)
  return outcome === 'sent' ? entries.length : 0
}

async function flushAll(): Promise<number> {
  const owner = offlineOwner()
  if (owner === null) return 0
  const pending = (await storedAll()).filter((entry) => entry.pending)
  let sent = 0
  for (let start = 0; start < pending.length; start += READING_PROGRESS_MAX_WRITES) {
    const count = await flushBatch(owner, pending.slice(start, start + READING_PROGRESS_MAX_WRITES))
    if (count === null) break
    sent += count
  }
  return sent
}

let flushing: Promise<number> | null = null

/** Sends every held position to the server. Returns how many were sent; stops quietly while still offline. */
export function flushQueuedProgress(): Promise<number> {
  flushing ??= flushAll().finally(() => {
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
 * server cannot give one. Positions of kept books are copied to the device as they are read.
 */
export async function loadFileProgressWithOffline(
  fileId: number,
  load: () => Promise<FlatReadingProgress | null>,
): Promise<FlatReadingProgress | null> {
  // A position still held here may be newer than the server's, so the server gets it before it is asked.
  if ((await stored(fileId))?.pending) await flushQueuedProgress().catch(() => 0)
  const held = await stored(fileId)
  if (held?.pending) return held.flat
  try {
    const flat = await load()
    if (!flat) return held?.flat ?? null
    void rememberServerProgress(flat)
    return flat
  } catch (reason) {
    if (!(reason instanceof NetworkError)) throw reason
    return held?.flat ?? null
  }
}

/** Saves a position, and holds it on this device when the server cannot be reached. */
export async function saveProgressWithOffline(write: ReadingProgressWrite, send: () => Promise<Response>): Promise<Response> {
  // Without a user there is nobody to hold a position for.
  if (offlineOwner() === null) return send()
  let res: Response
  try {
    res = await send()
  } catch (reason) {
    if (!(reason instanceof NetworkError)) throw reason
    return holdWrite(write)
  }
  if (isServerUnavailableStatus(res.status)) return holdWrite(write)
  if (res.ok) void afterSave(write).catch(() => {})
  return res
}

async function holdWrite(write: ReadingProgressWrite): Promise<Response> {
  await queueProgressWrite(write)
  return new Response(null, { status: 202 })
}

/** Moves the device copy along with a position the server took, so going offline later opens at the same page. */
async function afterSave(write: ReadingProgressWrite): Promise<void> {
  await flushQueuedProgress()
  const current = await stored(write.fileId)
  await rememberServerProgress(flatFromWrite(write, current?.flat ?? null))
}

/** How many positions are waiting to be sent to the server. */
export async function countQueuedProgress(): Promise<number> {
  return (await storedAll()).filter((entry) => entry.pending).length
}
