import type { AnnotationListResponse } from '@bookorbit/types'
import { isServerUnavailableStatus } from '@/lib/api'
import {
  changeMarkList,
  dropHeldMark,
  exclusively,
  getHeldMark,
  getMarkList,
  listHeldMarks,
  newMark,
  putHeldMark,
  putMarkList,
  shownPatch,
  type HeldMark,
  type Mark,
  type MarkFields,
  type MarkKind,
} from './marks-store'
import {
  fetchBookmarks,
  fetchHighlights,
  findSameHighlight,
  isUnreachable,
  sendChange,
  sendCreate,
  sendDelete,
  type SendOutcome,
} from './marks-server'
import { listOfflineBooks } from './offline-books'
import { offlineOwner, onOfflineOwnerChange } from './offline-owner'

const RETRY_MS = 60_000
const MAX_ROUNDS = 3
const PATH = /^\/api\/v1\/books\/(\d+)\/(annotations|bookmarks)(?:\/(-?\d+))?(?:\?(.*))?$/

type Send = (path: string) => Promise<Response>

interface MarkRequest {
  owner: number
  method: string
  path: string
  bookId: number
  kind: MarkKind
  id: number | null
  query: URLSearchParams
  body: MarkFields
}

interface KnownMark {
  item: Mark
  fileId: number | null
}

/** Marks the open readers were given, so one can be edited offline even when its book is not kept. */
const known = new Map<string, KnownMark>()
/**
 * Ids of marks made offline and sent since. An open reader still uses the negative id it was given, so
 * it keeps seeing that one until the app is opened again.
 */
const serverIds = new Map<string, number>()
const readerIds = new Map<string, number>()

onOfflineOwnerChange(() => {
  known.clear()
  serverIds.clear()
  readerIds.clear()
})

const nameOf = (kind: MarkKind, id: number) => `${kind}:${id}`
const serverIdOf = (kind: MarkKind, id: number) => serverIds.get(nameOf(kind, id)) ?? id

function asReaderSees(kind: MarkKind, item: Mark): Mark {
  const id = readerIds.get(nameOf(kind, item.id))
  return id === undefined ? item : { ...item, id }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function parseRequest(owner: number, path: string, init: RequestInit | undefined): MarkRequest | null {
  const match = PATH.exec(path)
  if (!match) return null
  return {
    owner,
    method: init?.method ?? 'GET',
    path,
    bookId: Number(match[1]),
    kind: match[2] as MarkKind,
    id: match[3] === undefined ? null : Number(match[3]),
    query: new URLSearchParams(match[4]),
    body: typeof init?.body === 'string' ? (JSON.parse(init.body) as MarkFields) : {},
  }
}

/**
 * Sends a reader's bookmark or highlight request. Without a connection, a change is held on this
 * device and answered as if it was saved, and a list comes from the copy of a kept book.
 */
export function marksWithOffline(path: string, init: RequestInit | undefined, send: Send): Promise<Response> {
  const owner = offlineOwner()
  const request = owner === null ? null : parseRequest(owner, path, init)
  if (!request) return send(path)
  return request.method === 'GET' ? readMarks(request, send) : writeMark(request, send)
}

// Reading

function applyHeld(items: readonly Mark[], held: readonly HeldMark[]): Mark[] {
  const byId = new Map(held.map((entry) => [entry.id, entry]))
  return items.flatMap((item) => {
    const entry = byId.get(item.id)
    if (!entry) return [item]
    return entry.action === 'delete' ? [] : [{ ...item, ...shownPatch(entry.patch ?? {}) }]
  })
}

function madeOffline(held: readonly HeldMark[]): Mark[] {
  return held.flatMap((entry) => (entry.action === 'create' && entry.item ? [entry.item] : []))
}

async function heldFor(kind: MarkKind, fileId: number): Promise<HeldMark[]> {
  return (await listHeldMarks()).filter((entry) => entry.kind === kind && entry.fileId === fileId)
}

function remember(kind: MarkKind, fileId: number | null, items: readonly Mark[]): void {
  for (const item of items) known.set(nameOf(kind, item.id), { item, fileId })
}

function knownMarks(kind: MarkKind, fileId: number): Mark[] | null {
  const items = [...known].filter(([name, mark]) => mark.fileId === fileId && mark.item.id > 0 && name.startsWith(kind)).map(([, mark]) => mark.item)
  return items.length > 0 ? items : null
}

async function readFromDevice(request: MarkRequest, fileId: number): Promise<Response | null> {
  const [copy, held] = await Promise.all([getMarkList(request.kind, fileId), heldFor(request.kind, fileId)])
  // A book that is open but not kept has no copy; the marks its reader was given earlier stand in.
  const list = copy ?? knownMarks(request.kind, fileId)
  const made = madeOffline(held)
  if (!list && made.length === 0) return null
  remember(request.kind, fileId, [...(list ?? []), ...made])
  const items = [...applyHeld(list ?? [], held), ...made].map((item) => asReaderSees(request.kind, item))
  const page = Number(request.query.get('page'))
  if (!page) return json(items)
  const pageSize = Number(request.query.get('pageSize')) || items.length
  return json({ items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize })
}

async function readFromServer(request: MarkRequest, fileId: number, res: Response): Promise<Response> {
  const { kind, bookId, owner } = request
  const body = (await res.clone().json()) as Mark[] | AnnotationListResponse
  const paged = !Array.isArray(body)
  const items = paged ? body.items.map((item): Mark => ({ ...item })) : body
  const page = paged ? body.page : 1
  if (page === 1) for (const { id } of knownMarks(kind, fileId) ?? []) known.delete(nameOf(kind, id))
  remember(kind, fileId, items)
  if (page === 1) {
    if (paged && items.length < body.total) void copyHighlights(owner, bookId, fileId, request.query.has('bookFileId')).catch(() => {})
    else void putMarkList(owner, kind, fileId, items).catch(() => {})
  }

  const held = await heldFor(kind, fileId)
  if (held.length === 0 && readerIds.size === 0) return res
  const made = madeOffline(held)
  const shown = [...applyHeld(items, held), ...(page === 1 ? made : [])].map((item) => asReaderSees(kind, item))
  if (!paged) return json(shown)
  const removed = held.filter((entry) => entry.action === 'delete').length
  return json({ ...body, items: shown, total: body.total + made.length - removed })
}

async function readMarks(request: MarkRequest, send: Send): Promise<Response> {
  const fileId = Number(request.query.get('readerFileId') ?? request.query.get('bookFileId'))
  if (!fileId) return send(request.path)
  if (navigator.onLine && (await listHeldMarks()).length > 0) await flushHeldMarks()
  let res: Response
  try {
    res = await send(request.path)
  } catch (reason) {
    const copy = isUnreachable(reason) ? await readFromDevice(request, fileId) : null
    if (copy) return copy
    throw reason
  }
  if (isServerUnavailableStatus(res.status)) return (await readFromDevice(request, fileId)) ?? res
  return res.ok ? readFromServer(request, fileId, res) : res
}

async function copyHighlights(owner: number, bookId: number, fileId: number, isPdf: boolean): Promise<void> {
  const items = await fetchHighlights(bookId, fileId, isPdf)
  if (items) await putMarkList(owner, 'annotations', fileId, items)
}

/** Copies the bookmarks and highlights of a kept book, so they show when it is opened without a connection. */
export async function copyMarks(book: { bookId: number; fileId: number; format: string }): Promise<void> {
  const owner = offlineOwner()
  if (owner === null) return
  const isPdf = book.format.toLowerCase() === 'pdf'
  const bookmarks = await fetchBookmarks(book.bookId, book.fileId, isPdf)
  if (bookmarks) await putMarkList(owner, 'bookmarks', book.fileId, bookmarks)
  await copyHighlights(owner, book.bookId, book.fileId, isPdf)
}

/** Books kept before their marks were copied along get the copy now. */
export async function copyMissingMarks(): Promise<void> {
  const owner = offlineOwner()
  for (const book of await listOfflineBooks()) {
    if (offlineOwner() !== owner) return
    if ((await getMarkList('annotations', book.fileId)) === null) await copyMarks(book)
  }
}

// Writing

function holdCreate(request: MarkRequest): Promise<Response> {
  return exclusively(async () => {
    const heldAt = new Date().toISOString()
    const item = newMark(request.kind, request.bookId, request.body, heldAt)
    const fileId = typeof request.body.bookFileId === 'number' ? request.body.bookFileId : null
    const { owner, kind, bookId, body } = request
    await putHeldMark(owner, { kind, id: item.id, bookId, fileId, action: 'create', item, body, patch: null, heldAt })
    remember(kind, fileId, [item])
    return json(item, 201)
  })
}

function holdEdit(request: MarkRequest, readerId: number): Promise<Response | null> {
  return exclusively(async () => {
    const { owner, kind, bookId, body, method } = request
    const id = serverIdOf(kind, readerId)
    const before = await getHeldMark(owner, kind, id)
    // Made here, never sent, and removed again: nothing is left to hold a change for.
    if (!before && id < 0) return new Response(null, { status: method === 'DELETE' ? 204 : 404 })
    const seen = known.get(nameOf(kind, id))
    const held: HeldMark = before ?? {
      kind,
      id,
      bookId,
      fileId: seen?.fileId ?? null,
      action: 'change',
      item: seen?.item ?? null,
      body: null,
      patch: null,
      heldAt: new Date().toISOString(),
    }
    if (method === 'DELETE') {
      if (held.action === 'create') await dropHeldMark(owner, held)
      else await putHeldMark(owner, { ...held, action: 'delete', patch: null })
      return new Response(null, { status: 204 })
    }
    if (!held.item || held.action === 'delete') return null
    const item = { ...held.item, ...shownPatch(body) }
    await putHeldMark(owner, { ...held, item, patch: { ...held.patch, ...body } })
    remember(kind, held.fileId, [item])
    return json(asReaderSees(kind, item))
  })
}

/** Keeps the change on this device. Null when it cannot be, and the caller reports the failure as before. */
async function hold(request: MarkRequest): Promise<Response | null> {
  try {
    return request.id === null ? await holdCreate(request) : await holdEdit(request, request.id)
  } catch {
    return null
  }
}

async function afterWrite(request: MarkRequest, id: number | null, saved: Mark | null): Promise<void> {
  const { kind, owner } = request
  if (id === null) {
    if (!saved) return
    const fileId = typeof request.body.bookFileId === 'number' ? request.body.bookFileId : null
    remember(kind, fileId, [saved])
    if (fileId !== null) await changeMarkList(owner, kind, fileId, (items) => [...items.filter((item) => item.id !== saved.id), saved])
    return
  }
  const seen = known.get(nameOf(kind, id))
  if (!seen) return
  if (request.method === 'DELETE') known.delete(nameOf(kind, id))
  else remember(kind, seen.fileId, [{ ...seen.item, ...shownPatch(request.body) }])
  if (seen.fileId === null) return
  await changeMarkList(owner, kind, seen.fileId, (items) =>
    request.method === 'DELETE'
      ? items.filter((item) => item.id !== id)
      : items.map((item) => (item.id === id ? { ...item, ...shownPatch(request.body) } : item)),
  )
}

async function writeMark(request: MarkRequest, send: Send): Promise<Response> {
  // Changes reach the server in the order they were made, so nothing overtakes one that waits.
  if ((await listHeldMarks()).length > 0) {
    const held = await hold(request)
    if (held) {
      if (navigator.onLine) void flushHeldMarks()
      return held
    }
  }
  const id = request.id === null ? null : serverIdOf(request.kind, request.id)
  if (id !== null && id < 0) return new Response(null, { status: 404 })
  const path = id === request.id ? request.path : request.path.replace(/-\d+$/, String(id))
  let res: Response
  try {
    res = await send(path)
  } catch (reason) {
    const held = isUnreachable(reason) ? await hold(request) : null
    if (!held) throw reason
    retryLater()
    return held
  }
  if (isServerUnavailableStatus(res.status)) {
    const held = await hold(request)
    if (held) retryLater()
    return held ?? res
  }
  if (!res.ok) return res
  const saved = res.status === 204 ? null : ((await res.clone().json()) as Mark)
  void afterWrite(request, id, saved).catch(() => {})
  return saved && id !== request.id ? json(asReaderSees(request.kind, saved), res.status) : res
}

// Sending what was held

export interface MarksFlush {
  sent: number
  /** Marks the server refused for good, because their book or the mark itself is gone. */
  rejected: number
}

const rejectedListeners = new Set<(count: number) => void>()

export function onMarksRejected(listener: (count: number) => void): void {
  rejectedListeners.add(listener)
}

/** What to change on a highlight the server already has, so it ends up as it was made here. */
function differences(server: Mark, held: Mark): MarkFields | null {
  const patch: MarkFields = {}
  if (server.color !== held.color) patch.color = held.color
  if (server.style !== held.style) patch.style = held.style
  if (held.note && server.note !== held.note) patch.note = held.note
  return Object.keys(patch).length > 0 ? patch : null
}

/** Gives a mark made offline its server id, and carries over what the user did to it meanwhile. */
async function settleCreate(owner: number, sent: HeldMark, server: Mark, patch: MarkFields | null): Promise<void> {
  const { kind, fileId } = sent
  await exclusively(async () => {
    const latest = await getHeldMark(owner, kind, sent.id)
    serverIds.set(nameOf(kind, sent.id), server.id)
    readerIds.set(nameOf(kind, server.id), sent.id)
    remember(kind, fileId, [{ ...server, ...shownPatch(latest?.patch ?? {}) }])
    const owed = { ...patch, ...latest?.patch }
    const next = { ...sent, id: server.id, body: null, item: { ...server, ...shownPatch(owed) } }
    if (!latest) await putHeldMark(owner, { ...next, action: 'delete', patch: null })
    else if (Object.keys(owed).length > 0) await putHeldMark(owner, { ...next, action: 'change', patch: owed })
    await dropHeldMark(owner, sent)
  })
  if (fileId !== null) await changeMarkList(owner, kind, fileId, (items) => [...items.filter((item) => item.id !== server.id), server])
}

/** Forgets a change the server took or refused, unless the user changed the mark again while it was sent. */
async function settleEdit(owner: number, sent: HeldMark, refused: boolean): Promise<void> {
  await exclusively(async () => {
    const latest = await getHeldMark(owner, sent.kind, sent.id)
    if (latest?.action === sent.action && JSON.stringify(latest.patch) === JSON.stringify(sent.patch)) await dropHeldMark(owner, sent)
  })
  if (sent.fileId === null) return
  await changeMarkList(owner, sent.kind, sent.fileId, (items) => (refused ? items.filter((item) => item.id !== sent.id) : applyHeld(items, [sent])))
}

class Flush {
  readonly done: MarksFlush = { sent: 0, rejected: 0 }
  private readonly highlights = new Map<string, Mark[]>()

  constructor(private readonly owner: number) {}

  private async savedBefore(held: HeldMark): Promise<Mark | null> {
    if (held.kind !== 'annotations' || held.fileId === null) return null
    const isPdf = !held.body?.cfi
    const name = `${held.bookId}:${held.fileId}`
    if (!this.highlights.has(name)) this.highlights.set(name, (await fetchHighlights(held.bookId, held.fileId, isPdf)) ?? [])
    return findSameHighlight(this.highlights.get(name)!, held)
  }

  private async create(held: HeldMark): Promise<SendOutcome['result']> {
    let existing: Mark | null
    try {
      existing = await this.savedBefore(held)
    } catch {
      return 'unavailable'
    }
    const outcome: SendOutcome = existing ? { result: 'sent', mark: existing } : await sendCreate(held)
    if (outcome.result === 'sent' && outcome.mark) {
      await settleCreate(this.owner, held, outcome.mark, existing && held.item ? differences(existing, held.item) : null)
    } else if (outcome.result === 'rejected') await dropHeldMark(this.owner, held)
    return outcome.result
  }

  private async edit(held: HeldMark): Promise<SendOutcome['result']> {
    const { result } = await (held.action === 'delete' ? sendDelete(held) : sendChange(held))
    if (result === 'sent' || result === 'rejected') await settleEdit(this.owner, held, result === 'rejected')
    // A mark that is already gone is what a removal wanted.
    return result === 'rejected' && held.action === 'delete' ? 'sent' : result
  }

  /** False when the server cannot take any more now. */
  private async sendAll(action: HeldMark['action']): Promise<boolean> {
    for (const listed of (await listHeldMarks()).filter((entry) => entry.action === action)) {
      if (offlineOwner() !== this.owner) return false
      // The user may have changed or removed it while the ones before it were sent.
      const held = await getHeldMark(this.owner, listed.kind, listed.id)
      if (held?.action !== action) continue
      const result = await (action === 'create' ? this.create(held) : this.edit(held))
      if (result === 'unavailable') return false
      if (result === 'sent') this.done.sent++
      if (result === 'rejected') this.done.rejected++
    }
    return true
  }

  async run(): Promise<MarksFlush> {
    // Removals go first: a bookmark removed and set again in one place would otherwise end up removed.
    // Creating comes before changes because it can leave a change behind.
    if ((await this.sendAll('delete')) && (await this.sendAll('create'))) await this.sendAll('change')
    return this.done
  }
}

/** Two tabs of the app share the store, so only one of them sends at a time. */
function acrossTabs<T>(work: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request('bookorbit-offline-marks', work) : work()
}

let flushing: Promise<MarksFlush> | null = null
let changedMeanwhile = false
let retryTimer: ReturnType<typeof setTimeout> | null = null

/** A server that restarts gives no "back online" event, so held marks are tried again after a while. */
function retryLater(): void {
  retryTimer ??= setTimeout(() => {
    retryTimer = null
    if (navigator.onLine) void flushHeldMarks()
  }, RETRY_MS)
}

async function flushAll(): Promise<MarksFlush> {
  const total: MarksFlush = { sent: 0, rejected: 0 }
  // Asked again while sending: something new is held, or the connection came back after this round gave up.
  for (let round = 0; round < MAX_ROUNDS && (round === 0 || changedMeanwhile); round++) {
    changedMeanwhile = false
    const owner = offlineOwner()
    if (owner === null || (await listHeldMarks()).length === 0) break
    const done = await acrossTabs(() => new Flush(owner).run())
    total.sent += done.sent
    total.rejected += done.rejected
  }
  if (total.rejected > 0) for (const listener of rejectedListeners) listener(total.rejected)
  if ((await listHeldMarks()).length > 0) retryLater()
  return total
}

/** Sends the bookmarks and highlights held on this device. Stops quietly while the server is out of reach. */
export function flushHeldMarks(): Promise<MarksFlush> {
  if (flushing) {
    changedMeanwhile = true
    return flushing
  }
  flushing = flushAll()
    .catch(() => ({ sent: 0, rejected: 0 }))
    .finally(() => {
      flushing = null
    })
  return flushing
}

export async function countHeldMarks(): Promise<number> {
  return (await listHeldMarks()).length
}
