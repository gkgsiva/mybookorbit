import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, NetworkError } from '@/lib/api'
import { useAnnotations } from '@/features/reader/epub/composables/useAnnotations'
import { useBookmarks } from '@/features/reader/epub/composables/useBookmarks'
import { useFileAnnotations } from '@/features/reader/shared/composables/useFileAnnotations'
import { copyMarks, countHeldMarks, flushHeldMarks, onMarksRejected } from '../lib/offline-marks'
import { pruneMarkLists } from '../lib/marks-store'
import { setOfflineOwner } from '../lib/offline-owner'

const databases = vi.hoisted(() => new Map<string, Map<string, unknown>>())

vi.mock('../lib/idb', () => ({
  createIdb: (name: string, parts: string[]) => {
    for (const part of parts) databases.set(`${name}/${part}`, new Map())
    const store = (part: string) => databases.get(`${name}/${part}`)!
    const under = (part: string, prefix = '') => [...store(part)].filter(([key]) => key.startsWith(prefix))
    return {
      get: (part: string, key: string) => Promise.resolve(structuredClone(store(part).get(key))),
      getAll: (part: string, prefix?: string) => Promise.resolve(under(part, prefix).map(([, value]) => structuredClone(value))),
      getAllKeys: (part: string, prefix?: string) => Promise.resolve(under(part, prefix).map(([key]) => key)),
      put: (part: string, key: string, value: unknown) => Promise.resolve(void store(part).set(key, structuredClone(value))),
      deleteMany: (part: string, keys: string[]) => Promise.resolve(keys.forEach((key) => store(part).delete(key))),
    }
  },
}))

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: vi.fn<typeof actual.api>() }
})

interface Row {
  id: number
  [field: string]: unknown
}

const BOOK = 9
const FILE = 7
const highlight = { cfi: 'epubcfi(/6/4!/4/2)', bookFileId: FILE, text: 'Call me Ishmael', color: 'yellow', style: 'highlight' }

/** A server with one book, which can be out of reach, restarting, or lose an answer after saving. */
const server = {
  state: 'up' as 'up' | 'offline' | 'restarting' | 'loses-answers' | 'book-gone',
  rows: { annotations: [] as Row[], bookmarks: [] as Row[] },
  nextId: 100,
  calls: [] as string[],

  handle(url: string, init?: RequestInit): Response {
    const method = init?.method ?? 'GET'
    const [, kind, id] = /\/books\/\d+\/(annotations|bookmarks)(?:\/(-?\d+))?/.exec(url)! as unknown as [string, 'annotations' | 'bookmarks', string?]
    const body = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {}
    if (method !== 'GET') this.calls.push(`${method} ${kind}${id ? `/${id}` : ''}`)
    const answer = (value: unknown, status = 200) =>
      new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
    if (this.state === 'book-gone') return answer({ message: 'Not found' }, 404)
    const rows = this.rows[kind]
    if (method === 'GET') {
      const page = Number(new URL(url, 'http://x').searchParams.get('page'))
      return answer(page ? { items: rows.slice((page - 1) * 100, page * 100), total: rows.length, page, pageSize: 100 } : rows)
    }
    if (method === 'POST') {
      const row = { note: null, ...body, id: this.nextId++, bookId: BOOK, jumpFileId: body.bookFileId, createdAt: 'server' }
      rows.push(row)
      return answer(row, 201)
    }
    const index = rows.findIndex((row) => row.id === Number(id))
    if (index < 0) return answer({ message: 'Not found' }, 404)
    if (method === 'DELETE') {
      rows.splice(index, 1)
      return answer(null, 204)
    }
    rows[index] = { ...rows[index]!, ...body }
    return answer(rows[index])
  },

  request(url: string, init?: RequestInit): Promise<Response> {
    if (this.state === 'offline') return Promise.reject(new NetworkError('Failed to fetch'))
    if (this.state === 'restarting') return Promise.resolve(new Response('<html>', { status: 503 }))
    const res = this.handle(url, init)
    if (this.state === 'loses-answers' && init?.method) return Promise.reject(new NetworkError('Load failed'))
    return Promise.resolve(res)
  },
}

async function openBook() {
  const annotations = useAnnotations()
  const bookmarks = useBookmarks()
  await bookmarks.load(BOOK, FILE)
  await annotations.load(BOOK, FILE)
  return { annotations, bookmarks }
}

describe('offline bookmarks and highlights', () => {
  let user = 1000

  beforeEach(async () => {
    for (const store of databases.values()) store.clear()
    Object.assign(server, { state: 'up', rows: { annotations: [], bookmarks: [] }, nextId: 100, calls: [] })
    vi.mocked(api).mockImplementation((url, init) => server.request(url as string, init))
    // A new user also forgets what the readers of the test before were given.
    setOfflineOwner(++user)
    databases.get('bookorbit-offline/books')!.set(`${user}:${FILE}`, { fileId: FILE, bookId: BOOK, format: 'epub', savedAt: '2026-12-01' })
    await flushHeldMarks()
  })

  it('shows the copied marks of a kept book offline', async () => {
    server.rows.annotations.push({ id: 1, ...highlight })
    server.rows.bookmarks.push({ id: 2, cfi: 'epubcfi(/6/8)', title: 'Two' })
    await copyMarks({ bookId: BOOK, fileId: FILE, format: 'epub' })
    server.state = 'offline'
    const { annotations, bookmarks } = await openBook()
    expect(annotations.annotations.value.map((a) => a.id)).toEqual([1])
    expect(bookmarks.bookmarks.value.map((b) => b.id)).toEqual([2])
    expect(annotations.loadError.value ?? bookmarks.loadError.value).toBeNull()
  })

  it('still reports a failure for a book that was never copied', async () => {
    server.state = 'offline'
    const { annotations, bookmarks } = await openBook()
    expect(annotations.loadError.value).not.toBeNull()
    expect(bookmarks.loadError.value).not.toBeNull()
  })

  it('keeps marks made offline, shows them on the next opening and sends them once', async () => {
    await openBook()
    server.state = 'offline'
    const { annotations, bookmarks } = await openBook()
    const made = await annotations.create(BOOK, { ...highlight, note: 'first line' })
    expect(made).toMatchObject({ cfi: highlight.cfi, jumpFileId: FILE, note: 'first line', origin: 'web' })
    expect(await bookmarks.toggle(BOOK, 'epubcfi(/6/8)', 'Chapter 1', FILE)).toBe(true)
    expect(bookmarks.bookmarks.value).toHaveLength(1)
    expect(await countHeldMarks()).toBe(2)

    const reopened = await openBook()
    expect(reopened.annotations.annotations.value).toMatchObject([{ text: 'Call me Ishmael', note: 'first line' }])
    expect(reopened.bookmarks.bookmarks.value).toMatchObject([{ title: 'Chapter 1' }])

    server.state = 'up'
    expect(await flushHeldMarks()).toEqual({ sent: 2, rejected: 0 })
    expect(await flushHeldMarks()).toEqual({ sent: 0, rejected: 0 })
    expect(server.rows.annotations).toMatchObject([{ ...highlight, note: 'first line', highlightedAt: made!.highlightedAt }])
    expect(server.rows.bookmarks).toMatchObject([{ cfi: 'epubcfi(/6/8)', title: 'Chapter 1', bookFileId: FILE }])
    expect(await countHeldMarks()).toBe(0)
  })

  it('sends a bookmark renamed offline with its new name and note', async () => {
    server.state = 'offline'
    const { bookmarks } = await openBook()
    await bookmarks.toggle(BOOK, 'epubcfi(/6/8)', 'Chapter 1', FILE)
    expect(await bookmarks.update(BOOK, bookmarks.bookmarks.value[0]!.id, { title: 'Whales', note: ' big ' })).toBe(true)
    expect(bookmarks.bookmarks.value).toMatchObject([{ title: 'Whales', note: 'big' }])
    server.state = 'up'
    await flushHeldMarks()
    expect(server.rows.bookmarks).toMatchObject([{ title: 'Whales', note: ' big ' }])
    expect(await countHeldMarks()).toBe(0)
  })

  it('holds edits and removals of marks the server has', async () => {
    server.rows.annotations.push({ id: 1, ...highlight, note: null }, { id: 2, ...highlight, cfi: 'epubcfi(/6/6)', note: null })
    await openBook()
    server.state = 'offline'
    const { annotations } = await openBook()
    expect(await annotations.update(BOOK, 1, { color: 'green' })).toMatchObject({ id: 1, color: 'green', text: 'Call me Ishmael' })
    expect(await annotations.updateNote(BOOK, 1, 'why')).toMatchObject({ color: 'green', note: 'why' })
    expect(await annotations.remove(BOOK, 2)).toBe(true)
    expect((await openBook()).annotations.annotations.value).toMatchObject([{ id: 1, color: 'green', note: 'why' }])

    server.state = 'up'
    await flushHeldMarks()
    expect(server.calls).toEqual(['DELETE annotations/2', 'PATCH annotations/1'])
    expect(server.rows.annotations).toMatchObject([{ id: 1, color: 'green', note: 'why' }])
  })

  it('sends nothing for a mark made and removed offline', async () => {
    server.state = 'offline'
    const { annotations } = await openBook()
    const made = await annotations.create(BOOK, highlight)
    await annotations.remove(BOOK, made!.id)
    server.state = 'up'
    await flushHeldMarks()
    expect(server.calls).toEqual([])
  })

  it('removes a bookmark before setting it again in the same place', async () => {
    server.rows.bookmarks.push({ id: 5, cfi: 'epubcfi(/6/8)', title: 'Old' })
    await openBook()
    server.state = 'offline'
    const { bookmarks } = await openBook()
    await bookmarks.toggle(BOOK, 'epubcfi(/6/8)', 'Old', FILE)
    await bookmarks.toggle(BOOK, 'epubcfi(/6/8)', 'New', FILE)
    server.state = 'up'
    await flushHeldMarks()
    expect(server.calls).toEqual(['DELETE bookmarks/5', 'POST bookmarks'])
    expect(server.rows.bookmarks).toMatchObject([{ title: 'New' }])
  })

  it('does not save a highlight twice when only the answer got lost', async () => {
    const { annotations } = await openBook()
    server.state = 'loses-answers'
    await annotations.create(BOOK, highlight)
    expect(server.rows.annotations).toHaveLength(1)
    server.state = 'up'
    expect(await flushHeldMarks()).toEqual({ sent: 1, rejected: 0 })
    expect(server.rows.annotations).toHaveLength(1)
  })

  it('lets the open reader go on with a mark that was sent meanwhile', async () => {
    const { annotations } = await openBook()
    server.state = 'offline'
    const made = await annotations.create(BOOK, highlight)
    server.state = 'up'
    await flushHeldMarks()
    await annotations.load(BOOK, FILE)
    expect(annotations.annotations.value.map((a) => a.id)).toEqual([made!.id])
    expect(await annotations.update(BOOK, made!.id, { color: 'blue' })).toMatchObject({ id: made!.id, color: 'blue' })
    expect(server.rows.annotations).toMatchObject([{ id: 100, color: 'blue' }])
    expect(await annotations.remove(BOOK, made!.id)).toBe(true)
    expect(server.rows.annotations).toEqual([])
  })

  it('carries over what the user does to a mark while it is being sent', async () => {
    server.state = 'offline'
    const { annotations } = await openBook()
    const edited = await annotations.create(BOOK, highlight)
    const removedInFlight = await annotations.create(BOOK, { ...highlight, cfi: 'epubcfi(/6/6)' })
    const removedBefore = await annotations.create(BOOK, { ...highlight, cfi: 'epubcfi(/6/10)' })
    server.state = 'up'
    let posts = 0
    vi.mocked(api).mockImplementation(async (url, init) => {
      const res = await server.request(url as string, init)
      if (init?.method !== 'POST') return res
      posts++
      if (posts === 1) await annotations.updateNote(BOOK, edited!.id, 'late note')
      if (posts === 2) {
        await annotations.remove(BOOK, removedInFlight!.id)
        await annotations.remove(BOOK, removedBefore!.id)
      }
      return res
    })
    await flushHeldMarks()
    expect(await countHeldMarks()).toBe(0)
    expect(server.rows.annotations).toMatchObject([{ cfi: highlight.cfi, note: 'late note' }])
    expect(posts).toBe(2)
  })

  it('keeps the other highlights of an open book that is not kept', async () => {
    databases.get('bookorbit-offline/books')!.clear()
    server.rows.annotations.push({ id: 1, ...highlight })
    const { annotations } = await openBook()
    server.state = 'offline'
    const made = await annotations.create(BOOK, { ...highlight, cfi: 'epubcfi(/6/6)' })
    await annotations.load(BOOK, FILE)
    expect(annotations.annotations.value.map((a) => a.id)).toEqual([1, made!.id])
  })

  it('holds a mark while the server restarts and keeps it until the server is back', async () => {
    const { annotations } = await openBook()
    server.state = 'restarting'
    expect(await annotations.create(BOOK, highlight)).not.toBeNull()
    expect(await flushHeldMarks()).toEqual({ sent: 0, rejected: 0 })
    expect(await countHeldMarks()).toBe(1)
  })

  it('gives up marks of a book that is gone and says how many', async () => {
    const rejected = vi.fn<(count: number) => void>()
    onMarksRejected(rejected)
    server.state = 'offline'
    const { annotations } = await openBook()
    await annotations.create(BOOK, highlight)
    server.state = 'book-gone'
    await flushHeldMarks()
    expect(rejected).toHaveBeenCalledWith(1)
    expect(await countHeldMarks()).toBe(0)
  })

  it('never shows or sends the marks of another user of the device', async () => {
    server.state = 'offline'
    const { annotations } = await openBook()
    await annotations.create(BOOK, highlight)
    setOfflineOwner(user + 5000)
    server.state = 'up'
    expect(await countHeldMarks()).toBe(0)
    await flushHeldMarks()
    expect(server.calls).toEqual([])
    setOfflineOwner(user)
    expect(await countHeldMarks()).toBe(1)
  })

  it('works for PDF highlights and copies all of them, page by page', async () => {
    databases.get('bookorbit-offline/books')!.set(`${user}:${FILE}`, { fileId: FILE, bookId: BOOK, format: 'pdf', savedAt: '2026-12-01' })
    const rect = { x: 1, y: 2, width: 3, height: 4 }
    for (let id = 1; id <= 150; id++) server.rows.annotations.push({ id: id + 1000, text: `t${id}`, pdf: { page: id, rect, rects: [rect] } })
    await copyMarks({ bookId: BOOK, fileId: FILE, format: 'pdf' })
    server.state = 'offline'
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => Promise.reject(new TypeError('Failed to fetch'))),
    )
    const pdf = useFileAnnotations(BOOK, FILE)
    expect(await pdf.load()).toBe(true)
    expect(await pdf.loadMore()).toBe(true)
    expect(pdf.annotations.value).toHaveLength(150)
    const made = await pdf.create({ bookFileId: FILE, text: '', color: '#FACC15', style: 'highlight', pdf: { page: 4, rect, rects: [rect] } })
    expect(made).toMatchObject({ pageno: 5, jumpFileId: FILE, pdf: { page: 4 } })
    vi.unstubAllGlobals()
    server.state = 'up'
    expect(await flushHeldMarks()).toEqual({ sent: 1, rejected: 0 })
  })

  it('drops the copy of a book that is no longer kept', async () => {
    server.rows.annotations.push({ id: 1, ...highlight })
    await copyMarks({ bookId: BOOK, fileId: FILE, format: 'epub' })
    expect(databases.get('bookorbit-offline-marks/lists')!.size).toBe(2)
    databases.get('bookorbit-offline/books')!.clear()
    await pruneMarkLists()
    expect(databases.get('bookorbit-offline-marks/lists')!.size).toBe(0)
  })
})
