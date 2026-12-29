import type { BookCard } from '@bookorbit/types'

export type SeriesSection = {
  key: string
  /** `series` holds every series card of a collapsed listing, where each card is a series of its own. */
  kind: 'series' | 'allSeries' | 'standalone'
  seriesId: number | null
  name: string | null
  books: BookCard[]
}

/** The sections of a listing sorted by series, in listing order: one per series, and one for books outside any series. */
export function seriesSections(books: BookCard[], collapsed: boolean): SeriesSection[] {
  const sections = new Map<string, SeriesSection>()
  for (const book of books) {
    const name = book.seriesName?.trim() || null
    const kind = name === null ? 'standalone' : collapsed ? 'allSeries' : 'series'
    const seriesId = kind === 'series' ? (book.seriesId ?? null) : null
    const key = kind === 'series' ? `series:${seriesId ?? name!.toLocaleLowerCase()}` : kind
    const section = sections.get(key)
    if (section) section.books.push(book)
    else sections.set(key, { key, kind, seriesId, name: kind === 'series' ? name : null, books: [book] })
  }
  return [...sections.values()]
}
