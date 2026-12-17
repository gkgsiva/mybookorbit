import { api } from '@/lib/api'
import type {
  CreateHardcoverLibraryPayload,
  HardcoverBucketFile,
  HardcoverLibraryJobStatus,
  HardcoverLibrarySummary,
  HardcoverUnmatchedPage,
  UpdateHardcoverLibraryPayload,
} from '@bookorbit/types'

const BASE = '/api/v1/hardcover-libraries'

async function read<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string | string[] }
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message
    throw new Error(message ?? fallback)
  }
  return res.json() as Promise<T>
}

function json(method: string, payload: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
}

export async function fetchHardcoverLibraryIds(): Promise<number[]> {
  return read(await api(BASE), 'Could not load Hardcover libraries')
}

export async function createHardcoverLibrary(payload: CreateHardcoverLibraryPayload): Promise<HardcoverLibrarySummary> {
  return read(await api(BASE, json('POST', payload)), 'Could not create the library')
}

export async function fetchHardcoverLibrary(libraryId: number): Promise<HardcoverLibrarySummary> {
  return read(await api(`${BASE}/${libraryId}`), 'Could not load the Hardcover library')
}

export async function updateHardcoverLibrary(libraryId: number, payload: UpdateHardcoverLibraryPayload): Promise<HardcoverLibrarySummary> {
  return read(await api(`${BASE}/${libraryId}`, json('PATCH', payload)), 'Could not save the settings')
}

export async function startHardcoverSync(libraryId: number): Promise<HardcoverLibraryJobStatus> {
  return read(await api(`${BASE}/${libraryId}/sync`, { method: 'POST' }), 'Could not start the sync')
}

export async function fetchBucketFolders(prefix: string): Promise<string[]> {
  const query = new URLSearchParams({ prefix })
  return read(await api(`${BASE}/bucket-folders?${query}`), 'Could not list bucket folders')
}

export async function fetchUnmatched(libraryId: number, page: number, size: number, q: string): Promise<HardcoverUnmatchedPage> {
  const query = new URLSearchParams({ page: String(page), size: String(size) })
  if (q.trim()) query.set('q', q.trim())
  return read(await api(`${BASE}/${libraryId}/unmatched?${query}`), 'Could not load unmatched books')
}

export async function searchBucketFiles(libraryId: number, q: string): Promise<HardcoverBucketFile[]> {
  const query = new URLSearchParams({ q })
  return read(await api(`${BASE}/${libraryId}/files?${query}`), 'Could not search the bucket')
}

export async function matchBook(libraryId: number, bookId: number, objectKey: string): Promise<HardcoverLibraryJobStatus> {
  return read(await api(`${BASE}/${libraryId}/match`, json('POST', { bookId, objectKey })), 'Could not match the book')
}

export async function autoMatch(libraryId: number, minScore?: number): Promise<{ queued: number }> {
  return read(await api(`${BASE}/${libraryId}/auto-match`, json('POST', minScore === undefined ? {} : { minScore })), 'Could not start matching')
}
