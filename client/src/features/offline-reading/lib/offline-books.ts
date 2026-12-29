import { getPrimaryBookFile } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { api } from '@/lib/api'
import { offlineDelete, offlineGet, offlineGetAll, offlineGetAllKeys, offlinePut } from './offline-db'
import { offlineOwner, ownedKey, ownerPrefix } from './offline-owner'

/** Formats the web reader can open from a file kept on the device. */
export const OFFLINE_FORMATS = new Set(['epub', 'mobi', 'azw3', 'azw', 'fb2', 'pdf'])

export interface OfflineBook {
  fileId: number
  bookId: number
  format: string
  title: string
  authors: string[]
  sizeBytes: number
  savedAt: string
  cover: Blob | null
}

export interface OfflineBookInput {
  fileId: number
  bookId: number
  format: string
  title: string
  authors: string[]
}

const changeListeners = new Set<() => void>()

/** Calls back after a book was kept or removed on this device. */
export function onOfflineBooksChange(listener: () => void): void {
  changeListeners.add(listener)
}

export function announceOfflineBooksChange(): void {
  for (const listener of changeListeners) listener()
}

const MIME: Record<string, string> = { pdf: 'application/pdf', epub: 'application/epub+zip' }

export function canKeepOffline(format: string | null | undefined): boolean {
  return !!format && OFFLINE_FORMATS.has(format.toLowerCase())
}

interface KeepableFile {
  id: number
  format: string | null
  role: string
}

/** The file to keep for a book: its primary file when the reader can open it, else its first file that it can. */
export function pickOfflineFile<F extends KeepableFile>(files: readonly F[]): (F & { format: string }) | null {
  const primary = getPrimaryBookFile(files)
  const file = primary && canKeepOffline(primary.format) ? primary : files.find((f) => canKeepOffline(f.format))
  return file?.format ? (file as F & { format: string }) : null
}

async function fetchCover(bookId: number, signal?: AbortSignal): Promise<Blob | null> {
  try {
    const res = await api(`/api/v1/books/${bookId}/cover`, { signal })
    return res.ok ? await res.blob() : null
  } catch {
    return null
  }
}

/** Downloads the book file and its cover and keeps them on this device. */
export async function keepBookOffline(input: OfflineBookInput, options: { signal?: AbortSignal } = {}): Promise<OfflineBook> {
  const { signal } = options
  const format = input.format.toLowerCase()
  if (!OFFLINE_FORMATS.has(format)) throw new Error(i18n.global.t('offlineReading.errors.format', { format }))
  const owner = offlineOwner()
  if (owner === null) throw new Error(i18n.global.t('offlineReading.errors.signedOut'))
  const res = await api(`/api/v1/books/files/${input.fileId}/serve`, { signal })
  if (!res.ok) throw new Error(i18n.global.t('offlineReading.errors.download', { status: res.status }))
  const blob = await res.blob()
  const cover = await fetchCover(input.bookId, signal)
  signal?.throwIfAborted()
  await requestPersistentStorage()
  const book: OfflineBook = { ...input, format, sizeBytes: blob.size, savedAt: new Date().toISOString(), cover }
  await offlinePut('blobs', input.fileId, blob)
  await offlinePut('books', ownedKey(owner, input.fileId), book)
  announceOfflineBooksChange()
  return book
}

export async function removeOfflineBook(fileId: number): Promise<void> {
  const owner = offlineOwner()
  if (owner === null) return
  await offlineDelete('books', ownedKey(owner, fileId))
  announceOfflineBooksChange()
  // The file is stored once per device, so it stays while another user of this browser keeps it.
  const keys = await offlineGetAllKeys('books')
  if (keys.some((key) => key === fileId || String(key).endsWith(`:${fileId}`))) return
  await offlineDelete('blobs', fileId)
}

export async function listOfflineBooks(): Promise<OfflineBook[]> {
  const owner = offlineOwner()
  if (owner === null) return []
  const books = await offlineGetAll<OfflineBook>('books', ownerPrefix(owner)).catch(() => [] as OfflineBook[])
  return books.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

/** The file ids of every book this user keeps on this device, without reading the books themselves. */
export async function listOfflineFileIds(): Promise<number[]> {
  const owner = offlineOwner()
  if (owner === null) return []
  const prefix = ownerPrefix(owner)
  const keys = await offlineGetAllKeys('books', prefix).catch(() => [])
  return keys.map((key) => Number(String(key).slice(prefix.length)))
}

export async function getOfflineBook(fileId: number): Promise<OfflineBook | null> {
  const owner = offlineOwner()
  if (owner === null) return null
  return (await offlineGet<OfflineBook>('books', ownedKey(owner, fileId)).catch(() => undefined)) ?? null
}

/** The kept copy of a book file, ready for the reader, or null when this file is not kept offline. */
export async function getOfflineFile(fileId: number): Promise<File | null> {
  const book = await getOfflineBook(fileId)
  if (!book) return null
  const blob = await offlineGet<Blob>('blobs', fileId).catch(() => undefined)
  if (!blob) return null
  return new File([blob], `book-file-${fileId}.${book.format}`, { type: MIME[book.format] ?? 'application/octet-stream' })
}

/**
 * Asks the browser not to clear kept books when the device runs low on space, and says whether it
 * agreed. Safari decides from how the site is used (an app added to the Home Screen counts).
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false
    if (await navigator.storage.persisted()) return true
    return await navigator.storage.persist()
  } catch {
    // Best effort: without it the books are still kept, only less firmly.
    return false
  }
}

export interface OfflineStorageInfo {
  usageBytes: number | null
  quotaBytes: number | null
  persisted: boolean
}

/** How much this site stores on the device, how much the browser allows, and whether it is protected from clearing. */
export async function offlineStorageInfo(): Promise<OfflineStorageInfo> {
  const info: OfflineStorageInfo = { usageBytes: null, quotaBytes: null, persisted: false }
  try {
    if (navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate()
      info.usageBytes = estimate.usage ?? null
      info.quotaBytes = estimate.quota ?? null
    }
    if (navigator.storage?.persisted) info.persisted = await navigator.storage.persisted()
  } catch {
    // Some browsers hide these; the page then shows no storage line.
  }
  return info
}

/** The book file as a response: the kept copy when there is one, otherwise from the server. */
export async function fetchBookFileWithOffline(fileId: number, signal?: AbortSignal): Promise<Response> {
  const kept = await getOfflineFile(fileId)
  if (kept) return new Response(kept, { status: 200, headers: { 'Content-Type': kept.type } })
  return api(`/api/v1/books/files/${fileId}/serve`, { signal })
}
