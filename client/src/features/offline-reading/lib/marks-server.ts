import type { AnnotationListResponse } from '@bookorbit/types'
import { api, isServerUnavailableStatus, NetworkError } from '@/lib/api'
import { jsonBody } from '@/lib/api-json'
import type { HeldMark, Mark, MarkFields, MarkKind } from './marks-store'

const PAGE_SIZE = 100
const MAX_PAGES = 100

export type SendOutcome = { result: 'sent'; mark: Mark | null } | { result: 'rejected' } | { result: 'later' } | { result: 'unavailable' }

function marksUrl(kind: MarkKind, bookId: number, rest = ''): string {
  return `/api/v1/books/${bookId}/${kind}${rest}`
}

export function isUnreachable(reason: unknown): boolean {
  // A reader that calls `fetch` itself gets the browser's own error.
  return reason instanceof NetworkError || reason instanceof TypeError
}

/** A refusal has to come from the app itself: a proxy's error page must not cost anyone a note. */
function isRefusal(res: Response): boolean {
  return res.headers.get('content-type')?.includes('json') ?? false
}

async function send(path: string, init: RequestInit): Promise<SendOutcome> {
  let res: Response
  try {
    res = await api(path, init)
  } catch {
    // No answer, or no session: both wait until there is one.
    return { result: 'unavailable' }
  }
  if (res.ok) return { result: 'sent', mark: res.status === 204 ? null : ((await res.json().catch(() => null)) as Mark | null) }
  // One mark the server fails on must not hold back the others.
  if (res.status === 500) return { result: 'later' }
  if (isServerUnavailableStatus(res.status)) return { result: 'unavailable' }
  return isRefusal(res) ? { result: 'rejected' } : { result: 'later' }
}

export function sendDelete(held: HeldMark): Promise<SendOutcome> {
  return send(marksUrl(held.kind, held.bookId, `/${held.id}`), { method: 'DELETE' })
}

export function sendChange(held: HeldMark): Promise<SendOutcome> {
  return send(marksUrl(held.kind, held.bookId, `/${held.id}`), jsonBody('PATCH', held.patch))
}

export async function sendCreate(held: HeldMark): Promise<SendOutcome> {
  const body = held.kind === 'annotations' ? { ...held.body, highlightedAt: held.heldAt } : held.body
  const outcome = await send(marksUrl(held.kind, held.bookId), jsonBody('POST', body))
  return outcome.result === 'sent' && typeof outcome.mark?.id !== 'number' ? { result: 'later' } : outcome
}

/** Every highlight the reader would list for this file, or null when the server would not say. */
export async function fetchHighlights(bookId: number, fileId: number, isPdf: boolean): Promise<Mark[] | null> {
  const items: Mark[] = []
  const file = isPdf ? `sortBy=position&sortDir=asc&bookFileId=${fileId}` : `readerFileId=${fileId}`
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await api(marksUrl('annotations', bookId, `?page=${page}&pageSize=${PAGE_SIZE}&${file}`))
    if (!res.ok) return null
    const body = (await res.json()) as AnnotationListResponse
    items.push(...body.items.map((item) => ({ ...item })))
    if (body.items.length === 0 || items.length >= body.total) break
  }
  return items
}

export async function fetchBookmarks(bookId: number, fileId: number, isPdf: boolean): Promise<Mark[] | null> {
  const res = await api(marksUrl('bookmarks', bookId, `?${isPdf ? 'kind=page&' : ''}readerFileId=${fileId}`))
  return res.ok ? ((await res.json()) as Mark[]) : null
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

function place(fields: MarkFields): string {
  const pdf = fields.pdf as { page: number; rects: Rect[] } | null | undefined
  if (pdf) return JSON.stringify([pdf.page, pdf.rects.map(({ x, y, width, height }) => [x, y, width, height])])
  const page = fields.page as { page: number } | null | undefined
  // A page can carry several notes, so the note tells them apart.
  if (page) return JSON.stringify([page.page, fields.note])
  return String(fields.cfi)
}

/**
 * The server does not recognise a highlight sent twice, and one whose answer got lost on the way was
 * already saved. This finds that one, so it is not saved again.
 */
export function findSameHighlight(items: readonly Mark[], held: HeldMark): Mark | null {
  if (!held.item) return null
  const wanted = place({ ...held.item, ...held.body })
  return items.find((item) => item.text === held.item?.text && place(item) === wanted) ?? null
}
