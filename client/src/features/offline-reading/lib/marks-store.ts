import type { AnnotationItem } from '@bookorbit/types'
import { createIdb } from './idb'
import { getOfflineBook, listOfflineFileIds } from './offline-books'
import { offlineOwner, ownerPrefix } from './offline-owner'

export type MarkKind = 'annotations' | 'bookmarks'

/** A bookmark or a highlight as the server returns it. The readers know the exact fields; this store only needs these. */
export interface Mark {
  id: number
  bookId: number
  [field: string]: unknown
}

export type MarkFields = Record<string, unknown>

/** What is still owed to the server for one mark. A mark made offline has a negative id until the server names it. */
export interface HeldMark {
  kind: MarkKind
  id: number
  bookId: number
  fileId: number | null
  action: 'create' | 'change' | 'delete'
  /** The mark as the reader shows it, null when only its removal is held. */
  item: Mark | null
  /** What the reader asked to create. Edits made before it is sent go to `patch`. */
  body: MarkFields | null
  patch: MarkFields | null
  heldAt: string
}

/** Kept apart from the kept books, so adding it needs no upgrade of their database. */
const db = createIdb<'lists' | 'held'>('bookorbit-offline-marks', ['lists', 'held'])

function markKey(owner: number, kind: MarkKind, id: number): string {
  return `${ownerPrefix(owner)}${kind}:${id}`
}

let tail: Promise<unknown> = Promise.resolve()

/** Runs one read-then-write of this store at a time, so an edit and a sync cannot overwrite each other. */
export function exclusively<T>(work: () => Promise<T>): Promise<T> {
  const run = tail.then(work)
  tail = run.catch(() => undefined)
  return run
}

export async function listHeldMarks(): Promise<HeldMark[]> {
  const owner = offlineOwner()
  if (owner === null) return []
  const held = await db.getAll<HeldMark>('held', ownerPrefix(owner)).catch(() => [])
  return held.sort((a, b) => a.heldAt.localeCompare(b.heldAt) || b.id - a.id)
}

export async function getHeldMark(owner: number, kind: MarkKind, id: number): Promise<HeldMark | null> {
  return (await db.get<HeldMark>('held', markKey(owner, kind, id))) ?? null
}

export async function putHeldMark(owner: number, held: HeldMark): Promise<void> {
  await db.put('held', markKey(owner, held.kind, held.id), held)
}

export async function dropHeldMark(owner: number, held: Pick<HeldMark, 'kind' | 'id'>): Promise<void> {
  await db.deleteMany('held', [markKey(owner, held.kind, held.id)])
}

/** The marks of a kept book as the server last gave them, or null when they were never copied. */
export async function getMarkList(kind: MarkKind, fileId: number): Promise<Mark[] | null> {
  const owner = offlineOwner()
  if (owner === null) return null
  return (await db.get<Mark[]>('lists', markKey(owner, kind, fileId)).catch(() => undefined)) ?? null
}

/** Copies the server's marks of a file to the device, for kept books only. */
export async function putMarkList(owner: number, kind: MarkKind, fileId: number, items: readonly Mark[]): Promise<void> {
  // The list was asked for as this user, and someone else may have signed in since.
  if (offlineOwner() !== owner || !(await getOfflineBook(fileId))) return
  await exclusively(() => db.put('lists', markKey(owner, kind, fileId), items))
}

/** Moves the device copy along with a change the server took. */
export async function changeMarkList(owner: number, kind: MarkKind, fileId: number, change: (items: Mark[]) => Mark[]): Promise<void> {
  await exclusively(async () => {
    const items = await db.get<Mark[]>('lists', markKey(owner, kind, fileId))
    if (items) await db.put('lists', markKey(owner, kind, fileId), change(items))
  })
}

/** Drops the copies of books that are no longer kept. Marks still owed to the server stay. */
export async function pruneMarkLists(): Promise<void> {
  const owner = offlineOwner()
  if (owner === null) return
  const kept = new Set(await listOfflineFileIds())
  const keys = await db.getAllKeys('lists', ownerPrefix(owner))
  const gone = keys.filter((key) => !kept.has(Number(String(key).split(':').at(-1))))
  if (gone.length > 0) await db.deleteMany('lists', gone)
}

function trimmedNote(note: unknown): string | null {
  return typeof note === 'string' && note.trim() ? note.trim() : null
}

/** A patch as it looks on the mark afterwards: the server trims notes and stores a blank one as none. */
export function shownPatch(patch: MarkFields): MarkFields {
  return 'note' in patch ? { ...patch, note: trimmedNote(patch.note) } : patch
}

let lastTemporaryId = 0

function temporaryId(): number {
  lastTemporaryId = Math.max(lastTemporaryId + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000))
  return -lastTemporaryId
}

function newHighlight(id: number, bookId: number, body: MarkFields, now: string): AnnotationItem {
  const { cfi, bookFileId, text, color, style, note, chapterTitle, pdf, page } = body as Partial<AnnotationItem> & { bookFileId?: number }
  const pageIndex = pdf?.page ?? page?.page
  return {
    id,
    bookId,
    cfi: cfi ?? null,
    jumpFileId: bookFileId ?? null,
    pageno: pageIndex === undefined ? null : pageIndex + 1,
    text: text ?? '',
    color: color ?? 'yellow',
    style: style ?? 'highlight',
    note: trimmedNote(note),
    chapterTitle: chapterTitle ?? null,
    origin: 'web',
    positionStatus: page ? null : 'exact',
    chapterIndex: null,
    highlightedAt: now,
    createdAt: now,
    updatedAt: now,
    pdf: pdf ?? null,
    page: page ?? null,
    starredAt: null,
  }
}

/** The mark the server would answer with, under a negative id until it does. */
export function newMark(kind: MarkKind, bookId: number, body: MarkFields, now: string): Mark {
  const id = temporaryId()
  if (kind === 'annotations') return { ...newHighlight(id, bookId, body, now) }
  return {
    id,
    bookId,
    cfi: body.cfi ?? null,
    title: body.title,
    note: null,
    bookFileId: body.bookFileId ?? null,
    pageIndex: body.page ?? null,
    createdAt: now,
    updatedAt: now,
  }
}
