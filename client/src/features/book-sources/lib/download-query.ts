export interface WantedBook {
  title: string
  authors: string[]
}

/** Author and title, without bracketed notes, as searched in IRC and scurry. */
export function downloadQuery({ title, authors }: WantedBook): string {
  return [authors[0] ?? '', title.replace(/\s*\([^()]*\)/g, '')].join(' ').trim()
}

export function scurrySearchUrl(scurryUrl: string | null, book: WantedBook): string | null {
  return scurryUrl ? `${scurryUrl}/?q=${encodeURIComponent(downloadQuery(book))}` : null
}
