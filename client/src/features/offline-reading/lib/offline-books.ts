import { api } from '@/lib/api'
import { offlineDelete, offlineGet, offlineGetAll, offlinePut } from './offline-db'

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

const MIME: Record<string, string> = { pdf: 'application/pdf', epub: 'application/epub+zip' }

export function canKeepOffline(format: string | null | undefined): boolean {
  return !!format && OFFLINE_FORMATS.has(format.toLowerCase())
}

async function fetchCover(bookId: number): Promise<Blob | null> {
  try {
    const res = await api(`/api/v1/books/${bookId}/cover`)
    return res.ok ? await res.blob() : null
  } catch {
    return null
  }
}

/** Downloads the book file and its cover and keeps them on this device. */
export async function keepBookOffline(input: OfflineBookInput): Promise<OfflineBook> {
  const format = input.format.toLowerCase()
  if (!OFFLINE_FORMATS.has(format)) throw new Error(`Books in ${format} cannot be kept offline yet`)
  const res = await api(`/api/v1/books/files/${input.fileId}/serve`)
  if (!res.ok) throw new Error(`Could not download the book (${res.status})`)
  const blob = await res.blob()
  const cover = await fetchCover(input.bookId)
  await requestPersistentStorage()
  const book: OfflineBook = { ...input, format, sizeBytes: blob.size, savedAt: new Date().toISOString(), cover }
  await offlinePut('blobs', input.fileId, blob)
  await offlinePut('books', input.fileId, book)
  return book
}

export async function removeOfflineBook(fileId: number): Promise<void> {
  await offlineDelete('books', fileId)
  await offlineDelete('blobs', fileId)
}

export async function listOfflineBooks(): Promise<OfflineBook[]> {
  const books = await offlineGetAll<OfflineBook>('books').catch(() => [] as OfflineBook[])
  return books.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

export async function getOfflineBook(fileId: number): Promise<OfflineBook | null> {
  return (await offlineGet<OfflineBook>('books', fileId).catch(() => undefined)) ?? null
}

/** The kept copy of a book file, ready for the reader, or null when this file is not kept offline. */
export async function getOfflineFile(fileId: number): Promise<File | null> {
  const book = await getOfflineBook(fileId)
  if (!book) return null
  const blob = await offlineGet<Blob>('blobs', fileId).catch(() => undefined)
  if (!blob) return null
  return new File([blob], `book-file-${fileId}.${book.format}`, { type: MIME[book.format] ?? 'application/octet-stream' })
}

/** Asks the browser not to clear kept books when the device runs low on space. */
async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist()
  } catch {
    // Best effort: without it the books are still kept, only less firmly.
  }
}

/** The book file as a response: the kept copy when there is one, otherwise from the server. */
export async function fetchBookFileWithOffline(fileId: number, signal?: AbortSignal): Promise<Response> {
  const kept = await getOfflineFile(fileId)
  if (kept) return new Response(kept, { status: 200, headers: { 'Content-Type': kept.type } })
  return api(`/api/v1/books/files/${fileId}/serve`, { signal })
}
