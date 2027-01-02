import type {
  AutoMatchState,
  BookFileStoreName,
  BookSources,
  BucketBookFilter,
  BucketBookPage,
  BucketBooksStatus,
  BucketCreateOptions,
  BucketCreateStatus,
  BucketScanStatus,
  CreateBucketBooksPayload,
  EditBucketBookPayload,
  BooksWithoutFilePage,
  BucketCopyStatus,
  BucketFile,
  BucketFileSuggestion,
  BucketFolderPage,
  BucketMatchRun,
  IrcJobView,
  MamDownloadStatus,
  MamSearch,
  MamSwitchState,
} from '@bookorbit/types'

import { api } from '@/lib/api'

const BASE = '/api/v1/book-sources'

async function request<T>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  const init =
    body === undefined
      ? method === 'DELETE'
        ? { method }
        : undefined
      : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  const response = await api(`${BASE}${path}`, init)
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as { message?: string | string[] } | null
    throw new Error([error?.message ?? `HTTP ${response.status}`].flat().join(', '))
  }
  return (response.status === 204 ? undefined : await response.json()) as T
}

export const fetchBookSources = () => request<BookSources>('')

export const fetchBucketFolder = (prefix: string, store: BookFileStoreName) =>
  request<BucketFolderPage>(`/bucket/folder?${new URLSearchParams({ prefix, store })}`)

export const searchBucket = (q: string, store: BookFileStoreName) => request<BucketFile[]>(`/bucket/search?${new URLSearchParams({ q, store })}`)

export const fetchSuggestions = (bookId: number, store: BookFileStoreName) =>
  request<BucketFileSuggestion[]>(`/books/${bookId}/suggestions?${new URLSearchParams({ store })}`)

export const copyBucketFile = (bookId: number, key: string, store: BookFileStoreName) =>
  request<BucketCopyStatus>(`/books/${bookId}/bucket-file`, { key, store })

export const fetchCopyStatus = (bookId: number) => request<BucketCopyStatus>(`/books/${bookId}/bucket-file`)

export const startIrcSearch = (bookId: number, query: string) => request<IrcJobView>(`/books/${bookId}/irc-search`, { query })

export const startIrcDownload = (bookId: number, searchJobId: string, index: number) =>
  request<IrcJobView>(`/books/${bookId}/irc-download`, { searchJobId, index })

export const fetchIrcJob = (bookId: number, jobId: string) => request<IrcJobView>(`/books/${bookId}/irc-jobs/${jobId}`)

export const fetchMamSwitch = () => request<MamSwitchState>('/mam')

export const setMamSwitch = (enabled: boolean) => request<MamSwitchState>('/mam', { enabled }, 'PUT')

const mamPath = (bookId: number) => `/books/${bookId}/mam`

export const startMamSearch = (bookId: number, query: string) => request<MamSearch>(`${mamPath(bookId)}/searches`, { query })

export const fetchMamSearch = (bookId: number, searchId: string) => request<MamSearch>(`${mamPath(bookId)}/searches/${searchId}`)

export const startMamDownload = (bookId: number, searchId: string, torrentId: number, useWedge: boolean) =>
  request<MamDownloadStatus>(`${mamPath(bookId)}/download`, { searchId, torrentId, useWedge })

export const fetchMamDownload = (bookId: number) => request<MamDownloadStatus>(`${mamPath(bookId)}/download`)

export const chooseMamFile = (bookId: number, path: string) => request<void>(`${mamPath(bookId)}/download/file`, { path })

export const stopMamDownload = (bookId: number) => request<void>(`${mamPath(bookId)}/download`, undefined, 'DELETE')

export function fetchBooksWithoutFile(libraryId: number, page: number, size: number, q: string) {
  const params = new URLSearchParams({ page: String(page), size: String(size) })
  if (q) params.set('q', q)
  return request<BooksWithoutFilePage>(`/libraries/${libraryId}/books?${params}`)
}

export const matchLibrary = (libraryId: number) => request<BucketMatchRun>(`/libraries/${libraryId}/match`, {})

export const fetchAutoMatch = (libraryId: number) => request<AutoMatchState>(`/libraries/${libraryId}/auto-match`)

export const setAutoMatch = (libraryId: number, enabled: boolean) => request<AutoMatchState>(`/libraries/${libraryId}/auto-match`, { enabled }, 'PUT')

export const fetchMatchStatus = (libraryId: number) => request<BucketMatchRun>(`/libraries/${libraryId}/match`)

export function fetchBucketBooks(libraryId: number, { page, size, q, show }: { page: number; size: number; q: string; show: BucketBookFilter }) {
  const params = new URLSearchParams({ page: String(page), size: String(size), show })
  if (q) params.set('q', q)
  return request<BucketBookPage>(`/libraries/${libraryId}/new-books?${params}`)
}

export const fetchBucketBooksStatus = (libraryId: number) => request<BucketBooksStatus>(`/libraries/${libraryId}/new-books/status`)

export const scanBucket = () => request<BucketScanStatus>('/bucket/scan', {})

export const createBucketBooks = (libraryId: number, payload: CreateBucketBooksPayload) =>
  request<BucketCreateStatus>(`/libraries/${libraryId}/new-books`, payload)

export const createClearBucketBooks = (libraryId: number, options: BucketCreateOptions) =>
  request<BucketCreateStatus>(`/libraries/${libraryId}/new-books/clear`, options)

export const stopCreatingBucketBooks = (libraryId: number) => request<BucketCreateStatus>(`/libraries/${libraryId}/new-books/stop`, {})

export const editBucketBook = (workId: string, payload: EditBucketBookPayload) =>
  request<{ workId: string }>(`/bucket/works/${workId}`, payload, 'PATCH')

export const hideBucketBooks = (workIds: string[], hidden: boolean) => request<void>('/bucket/works/hide', { workIds, hidden })
