export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function bookByline(book: { authors: string[]; seriesName: string | null; seriesPosition: string | null }): string {
  const parts = [book.authors.join(', ')]
  if (book.seriesName) parts.push(book.seriesPosition ? `${book.seriesName} #${book.seriesPosition}` : book.seriesName)
  return parts.filter(Boolean).join(' · ')
}

/** Author and title, without bracketed notes, as searched in IRC and scurry. */
export function downloadQuery(book: { title: string; authors: string[] }): string {
  return [book.authors[0] ?? '', book.title.replace(/\s*\([^()]*\)/g, '')].join(' ').trim()
}

/** The scurry search page for a book, or null when SCURRY_URL is not set. */
export function scurrySearchUrl(scurryUrl: string | null | undefined, book: { title: string; authors: string[] }): string | null {
  return scurryUrl ? `${scurryUrl}/?q=${encodeURIComponent(downloadQuery(book))}` : null
}
