import {
  isSameName,
  type BookCard,
  type Collection,
  type CollectionType,
  type LibraryBookMatch,
  type LibraryBookMatches,
  type MetadataCandidate,
} from '@bookorbit/types'
import { candidateKey } from '@/features/book/lib/metadata-match'
import { providerBookItem } from './provider-book'

/** The author or series a collection is made for. `id` is null when the library has none of its books yet. */
export type BookSource = { type: Exclude<CollectionType, 'custom'>; id: number | null; name: string }

/** `similar` is a book online that may be one of the library's, which only the reader can tell. */
export type SourceBookStatus = 'withFiles' | 'withoutFiles' | 'similar' | 'notInLibrary'

export type NewBookItem = ReturnType<typeof providerBookItem> & { separateBook: true }

export type SourceBook = {
  key: string
  status: SourceBookStatus
  title: string
  authors: string[]
  seriesName: string | null
  seriesIndex: string | null
  publishedYear: number | null
  /** Set for a book of the library. */
  bookId: number | null
  coverVersion: string | null
  /** The online cover, for a book that is not in the library. */
  coverUrl: string | null
  matches: LibraryBookMatch[]
  item: NewBookItem | null
}

/** The online results that are one book, told apart by title. */
export type CandidateGroup = { key: string; candidates: MetadataCandidate[]; namesSource: boolean }

function words(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function candidateTitle(candidate: MetadataCandidate): string {
  return (candidate.title ?? candidate.displayTitle ?? '').trim()
}

const TRAILING_NOTE = /\s*[([]([^)\]]*)[)\]]\s*$/

/** Goodreads titles end in the series, as in "The Final Empire (Mistborn, #1)", which is stored on its own. */
function withoutSeriesNote(title: string, seriesName: string | null | undefined): string {
  const note = TRAILING_NOTE.exec(title)?.[1]
  return note && seriesName && words(note).includes(words(seriesName)) ? title.replace(TRAILING_NOTE, '') || title : title
}

/**
 * The part of a title that names the book. Stores put the series in the title in their own ways:
 * "Mistborn: The Final Empire", "The Final Empire (Mistborn, #1)", "The Final Empire: Mistborn Book 1".
 */
function titleKey(candidate: MetadataCandidate, seriesName: string | null): string {
  const title = candidateTitle(candidate).replace(TRAILING_NOTE, '')
  const separator = title.indexOf(':')
  if (separator > 0 && seriesName) {
    const head = title.slice(0, separator)
    const tail = title.slice(separator + 1)
    if (words(tail).includes(words(seriesName))) return words(head)
    if (isSameName(head, seriesName) && !/^\s*(?:(?:book|vol(?:ume)?)\W*)?\d/i.test(tail)) return words(tail)
  }
  return words(title) || candidateTitle(candidate).toLowerCase()
}

export function candidateNamesSource(candidate: MetadataCandidate, source: BookSource): boolean {
  if (source.type === 'author') return candidate.authors?.some((name) => isSameName(name, source.name)) ?? false
  return isSameName(candidate.seriesName, source.name)
}

/** One group per book. Volumes that share a title stay apart by their number. */
export function groupCandidates(candidates: MetadataCandidate[], source: BookSource): CandidateGroup[] {
  const groups = new Map<string, CandidateGroup>()
  for (const candidate of candidates) {
    if (!candidateTitle(candidate)) continue
    const namesSource = candidateNamesSource(candidate, source)
    if (source.type === 'author' && !namesSource) continue
    const seriesName = source.type === 'series' ? source.name : (candidate.seriesName ?? null)
    const title = titleKey(candidate, seriesName)
    const isSeriesTitle = isSameName(title, seriesName)
    const key = isSeriesTitle && candidate.seriesIndex != null ? `${title}#${candidate.seriesIndex}` : title
    const group = groups.get(key)
    if (group) {
      group.candidates.push(candidate)
      group.namesSource ||= namesSource
    } else groups.set(key, { key, candidates: [candidate], namesSource })
  }
  return [...groups.values()]
}

function completeness(candidate: MetadataCandidate, source: BookSource): number {
  return (
    (candidateNamesSource(candidate, source) ? 8 : 0) +
    (candidate.isbn13 || candidate.isbn10 ? 4 : 0) +
    (candidate.coverUrl ? 2 : 0) +
    (candidate.description ? 1 : 0)
  )
}

/** The fullest result stands for the group, with the ids the other providers know the book by. */
export function groupItem(group: CandidateGroup, source: BookSource, libraryId: number): NewBookItem {
  const [lead, ...others] = [...group.candidates].sort((a, b) => completeness(b, source) - completeness(a, source))
  const withCover = lead!.coverUrl ? lead! : others.find((candidate) => candidate.coverUrl)
  const item = providerBookItem({ ...lead!, coverUrl: withCover?.coverUrl, authors: lead!.authors ?? [] }, libraryId)
  const providerIdentifiers: Record<string, string> = {}
  for (const candidate of [lead!, ...others]) {
    if (candidate.providerId) providerIdentifiers[candidate.provider] ??= candidate.providerId
  }
  const namesSeries = source.type === 'author' && !item.series ? others.find((candidate) => candidate.seriesName) : undefined
  if (namesSeries) item.series = providerBookItem(namesSeries, libraryId).series
  const series =
    source.type === 'series' ? { ...(item.series && candidateNamesSource(lead!, source) ? item.series : {}), name: source.name } : item.series
  return { ...item, title: withoutSeriesNote(item.title, series?.name), series, providerIdentifiers, separateBook: true }
}

function numbersDiffer(a: string | null | undefined, b: string | null | undefined): boolean {
  return a != null && a !== '' && b != null && b !== '' && Number(a) !== Number(b)
}

/** The library's own copy, when an id, title and author, or title and place in the series leave no doubt. */
function isCertain(match: LibraryBookMatch, position: string | undefined): boolean {
  if (match.confirmed) return true
  if (!match.reasons.includes('author') || numbersDiffer(position, match.seriesIndex)) return false
  if (match.reasons.includes('title')) return true
  return match.reasons.includes('similar-title') && match.reasons.includes('series') && !!position && !!match.seriesIndex
}

function certainMatch(item: NewBookItem, matches: LibraryBookMatch[]): LibraryBookMatch | null {
  return matches.find((match) => match.confirmed) ?? matches.find((match) => isCertain(match, item.series?.position)) ?? null
}

export function libraryBook(book: BookCard): SourceBook {
  return {
    key: `library:${book.id}`,
    status: book.files.length > 0 ? 'withFiles' : 'withoutFiles',
    title: book.title ?? '',
    authors: book.authors,
    seriesName: book.seriesName,
    seriesIndex: book.seriesIndex != null ? String(book.seriesIndex) : null,
    publishedYear: book.publishedYear,
    bookId: book.id,
    coverVersion: book.coverVersion,
    coverUrl: null,
    matches: [],
    item: null,
  }
}

export function onlineBook(group: CandidateGroup, item: NewBookItem, { matches }: LibraryBookMatches): SourceBook {
  const match = certainMatch(item, matches)
  if (match) {
    return {
      key: `library:${match.bookId}`,
      status: match.hasFiles ? 'withFiles' : 'withoutFiles',
      title: match.title,
      authors: match.authors,
      seriesName: match.seriesName,
      seriesIndex: match.seriesIndex,
      publishedYear: match.publishedYear,
      bookId: match.bookId,
      coverVersion: null,
      coverUrl: null,
      matches: [],
      item: null,
    }
  }
  return {
    key: `online:${group.key}`,
    status: matches.length > 0 ? 'similar' : 'notInLibrary',
    title: item.title,
    authors: item.authors,
    seriesName: item.series?.name ?? null,
    seriesIndex: item.series?.position ?? null,
    publishedYear: item.publishedYear ?? null,
    bookId: null,
    coverVersion: null,
    coverUrl: item.coverUrl ?? null,
    matches,
    item,
  }
}

/** What a similar book starts as: the library's copy when its number in the series agrees, else a new book. */
export function suggestedMatch(book: SourceBook): number | null {
  if (book.seriesIndex === null) return null
  return book.matches.find((match) => match.seriesIndex && !numbersDiffer(book.seriesIndex, match.seriesIndex))?.bookId ?? null
}

export function sortSourceBooks(books: SourceBook[], type: BookSource['type']): SourceBook[] {
  const order = (book: SourceBook) => {
    const value = type === 'series' ? (book.seriesIndex ? Number(book.seriesIndex) : NaN) : (book.publishedYear ?? NaN)
    return Number.isNaN(value) ? Infinity : value
  }
  return [...books].sort((a, b) => {
    const left = order(a)
    const right = order(b)
    return left === right ? a.title.localeCompare(b.title, undefined, { numeric: true }) : left - right
  })
}

export type SourceBookGroup = { key: string; name: string | null; books: SourceBook[] }

/** Providers write one series as "Expanse", "The Expanse" or "The Expanse Series". */
function seriesKey(name: string | null): string {
  const key = words(name ?? '')
  return key.replace(/^the (?=.)/, '').replace(/(?<=.) series$/, '')
}

/** A new book takes the group's spelling, or it would start a second series next to the one it was shown in. */
function withSeriesName(book: SourceBook, name: string): SourceBook {
  if (!book.item?.series) return book
  return { ...book, seriesName: name, item: { ...book.item, series: { ...book.item.series, name } } }
}

/** An author's books as the collection page shows them: each series in reading order, then the standalone books. */
export function groupSourceBooks(books: SourceBook[]): SourceBookGroup[] {
  const groups = new Map<string, SourceBookGroup>()
  for (const book of books) {
    const key = seriesKey(book.seriesName)
    const group = groups.get(key)
    if (group) group.books.push(book)
    else groups.set(key, { key, name: key ? book.seriesName : null, books: [book] })
  }
  const standalone = groups.get('')
  groups.delete('')
  const series = [...groups.values()].map((group) => {
    const name = group.books.find((book) => book.bookId !== null)?.seriesName ?? group.name!
    return { ...group, name, books: sortSourceBooks(group.books, 'series').map((book) => withSeriesName(book, name)) }
  })
  series.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }))
  return standalone ? [...series, standalone] : series
}

/** The way most results spell the name, so a new author or series is not stored as it was typed. */
export function commonSpelling(candidates: MetadataCandidate[], source: BookSource): string {
  const counts = new Map<string, number>()
  for (const candidate of candidates) {
    const names = source.type === 'author' ? (candidate.authors ?? []) : [candidate.seriesName ?? '']
    for (const name of names) {
      if (isSameName(name, source.name)) counts.set(name.trim(), (counts.get(name.trim()) ?? 0) + 1)
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? source.name
}

const MAX_OTHER_NAMES = 6

/** Names in the results that hold what was typed, such as "Brandon Sanderson" for "sanderson". */
export function otherSourceNames(candidates: MetadataCandidate[], source: BookSource): string[] {
  const typed = words(source.name).split(' ')
  const names: string[] = []
  for (const candidate of candidates) {
    for (const name of source.type === 'author' ? (candidate.authors ?? []) : [candidate.seriesName ?? '']) {
      const found = words(name).split(' ')
      if (!typed.every((word) => found.includes(word)) || isSameName(name, source.name)) continue
      if (!names.some((known) => isSameName(known, name))) names.push(name.trim())
    }
  }
  return names.slice(0, MAX_OTHER_NAMES)
}

export function uniqueCandidates(candidates: MetadataCandidate[]): MetadataCandidate[] {
  return [...new Map(candidates.map((candidate) => [candidateKey(candidate), candidate])).values()]
}

/** The source fields `POST /collections` takes. */
export function sourcePayload(source: BookSource): Pick<Partial<Collection>, 'authorId' | 'seriesId'> & { sourceName?: string } {
  if (source.id === null) return { sourceName: source.name }
  return source.type === 'author' ? { authorId: source.id } : { seriesId: source.id }
}
