import { api } from '@/lib/api'
import type {
  CreateHardcoverLibraryPayload,
  HardcoverBucketFile,
  HardcoverFolderCollectionPayload,
  HardcoverFolderFilesPage,
  HardcoverLibraryJobStatus,
  HardcoverLibrarySummary,
  HardcoverMatchedPage,
  HardcoverNextBook,
  HardcoverSeriesCandidate,
  HardcoverSeriesLinkFilter,
  HardcoverSeriesLinkPage,
  HardcoverSeriesPage,
  HardcoverStatusSyncState,
  HardcoverUnmatchedPage,
  IrcJobView,
  UpdateHardcoverLibraryPayload,
  UpdateHardcoverSeriesLinkPayload,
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

export async function matchBook(libraryId: number, bookId: number, objectKey: string, replace = false): Promise<HardcoverLibraryJobStatus> {
  const payload = replace ? { bookId, objectKey, replace } : { bookId, objectKey }
  return read(await api(`${BASE}/${libraryId}/match`, json('POST', payload)), 'Could not match the book')
}

export async function fetchMatched(libraryId: number, page: number, size: number, q: string): Promise<HardcoverMatchedPage> {
  const query = new URLSearchParams({ page: String(page), size: String(size) })
  if (q.trim()) query.set('q', q.trim())
  return read(await api(`${BASE}/${libraryId}/matched?${query}`), 'Could not load matched books')
}

export async function unmatchBook(libraryId: number, bookId: number): Promise<HardcoverLibrarySummary> {
  return read(await api(`${BASE}/${libraryId}/unmatch`, json('POST', { bookId })), 'Could not unmatch the book')
}

export async function fetchFolderFiles(libraryId: number, prefix: string, direct = false): Promise<HardcoverFolderFilesPage> {
  const query = new URLSearchParams({ prefix })
  if (direct) query.set('direct', 'true')
  return read(await api(`${BASE}/${libraryId}/folder-files?${query}`), 'Could not list the folder')
}

export async function startFolderCollection(libraryId: number, payload: HardcoverFolderCollectionPayload): Promise<HardcoverLibraryJobStatus> {
  return read(await api(`${BASE}/${libraryId}/folder-collection`, json('POST', payload)), 'Could not start the collection')
}

export async function fetchMyCollections(): Promise<{ id: number; name: string }[]> {
  const rows = await read<{ id: number; name: string }[]>(await api('/api/v1/collections'), 'Could not load your collections')
  return rows.map(({ id, name }) => ({ id, name }))
}

export async function autoMatch(libraryId: number, minScore?: number): Promise<{ queued: number }> {
  return read(await api(`${BASE}/${libraryId}/auto-match`, json('POST', minScore === undefined ? {} : { minScore })), 'Could not start matching')
}

export async function fetchSeries(libraryId: number, page: number, size: number, q: string, gapsOnly: boolean): Promise<HardcoverSeriesPage> {
  const query = new URLSearchParams({ page: String(page), size: String(size) })
  if (q.trim()) query.set('q', q.trim())
  if (gapsOnly) query.set('gaps', 'true')
  return read(await api(`${BASE}/${libraryId}/series?${query}`), 'Could not load series')
}

export async function fetchSeriesLinks(
  libraryId: number,
  page: number,
  size: number,
  q: string,
  filter: HardcoverSeriesLinkFilter,
): Promise<HardcoverSeriesLinkPage> {
  const query = new URLSearchParams({ page: String(page), size: String(size), filter })
  if (q.trim()) query.set('q', q.trim())
  return read(await api(`${BASE}/${libraryId}/series-links?${query}`), 'Could not load your series')
}

export async function fetchSeriesCandidates(libraryId: number, seriesId: number): Promise<HardcoverSeriesCandidate[]> {
  return read(await api(`${BASE}/${libraryId}/series-links/${seriesId}/candidates`), 'Could not search Hardcover series')
}

export async function updateSeriesLink(
  libraryId: number,
  seriesId: number,
  payload: UpdateHardcoverSeriesLinkPayload,
): Promise<HardcoverLibraryJobStatus> {
  return read(await api(`${BASE}/${libraryId}/series-links/${seriesId}`, json('PUT', payload)), 'Could not change the series')
}

export async function fetchNextToRead(libraryId: number): Promise<HardcoverNextBook[]> {
  return read(await api(`${BASE}/${libraryId}/next`), 'Could not load what to read next')
}

export async function fetchStatusSync(libraryId: number): Promise<HardcoverStatusSyncState> {
  return read(await api(`${BASE}/${libraryId}/status-sync`), 'Could not load the reading status setting')
}

export async function setStatusSync(libraryId: number, enabled: boolean): Promise<HardcoverStatusSyncState> {
  return read(await api(`${BASE}/${libraryId}/status-sync`, json('PUT', { enabled })), 'Could not change the reading status setting')
}

export async function startIrcSearch(libraryId: number, bookId: number, query?: string): Promise<IrcJobView> {
  const payload = query?.trim() ? { query: query.trim() } : {}
  return read(await api(`${BASE}/${libraryId}/books/${bookId}/irc-search`, json('POST', payload)), 'Could not start the IRC search')
}

export async function startIrcDownload(libraryId: number, bookId: number, searchJobId: string, index: number): Promise<IrcJobView> {
  return read(await api(`${BASE}/${libraryId}/books/${bookId}/irc-download`, json('POST', { searchJobId, index })), 'Could not start the download')
}

export async function fetchIrcJob(libraryId: number, bookId: number, jobId: string): Promise<IrcJobView> {
  return read(await api(`${BASE}/${libraryId}/books/${bookId}/irc-jobs/${encodeURIComponent(jobId)}`), 'Could not read the IRC job')
}
