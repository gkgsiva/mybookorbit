import type {
  BookSources,
  BooksWithoutFilePage,
  BucketCopyStatus,
  BucketFile,
  BucketFileSuggestion,
  BucketFolderPage,
  BucketMatchStatus,
  IrcJobView,
} from '@bookorbit/types'

import { api } from '@/lib/api'

const BASE = '/api/v1/book-sources'

async function request<T>(path: string, body?: unknown): Promise<T> {
  const init = body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  const response = await api(`${BASE}${path}`, init)
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as { message?: string | string[] } | null
    throw new Error([error?.message ?? `HTTP ${response.status}`].flat().join(', '))
  }
  return response.json() as Promise<T>
}

export const fetchBookSources = () => request<BookSources>('')

export const fetchBucketFolder = (prefix: string) => request<BucketFolderPage>(`/bucket/folder?${new URLSearchParams({ prefix })}`)

export const searchBucket = (q: string) => request<BucketFile[]>(`/bucket/search?${new URLSearchParams({ q })}`)

export const fetchSuggestions = (bookId: number) => request<BucketFileSuggestion[]>(`/books/${bookId}/suggestions`)

export const copyBucketFile = (bookId: number, key: string) => request<BucketCopyStatus>(`/books/${bookId}/bucket-file`, { key })

export const fetchCopyStatus = (bookId: number) => request<BucketCopyStatus>(`/books/${bookId}/bucket-file`)

export const startIrcSearch = (bookId: number, query: string) => request<IrcJobView>(`/books/${bookId}/irc-search`, { query })

export const startIrcDownload = (bookId: number, searchJobId: string, index: number) =>
  request<IrcJobView>(`/books/${bookId}/irc-download`, { searchJobId, index })

export const fetchIrcJob = (bookId: number, jobId: string) => request<IrcJobView>(`/books/${bookId}/irc-jobs/${jobId}`)

export function fetchBooksWithoutFile(libraryId: number, page: number, size: number, q: string) {
  const params = new URLSearchParams({ page: String(page), size: String(size) })
  if (q) params.set('q', q)
  return request<BooksWithoutFilePage>(`/libraries/${libraryId}/books?${params}`)
}

export const matchLibrary = (libraryId: number) => request<{ queued: number }>(`/libraries/${libraryId}/match`, {})

export const fetchMatchStatus = (libraryId: number) => request<BucketMatchStatus>(`/libraries/${libraryId}/match`)
