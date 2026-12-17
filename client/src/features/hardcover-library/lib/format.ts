export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function bookByline(book: { authors: string[]; seriesName: string | null; seriesPosition: string | null }): string {
  const parts = [book.authors.join(', ')]
  if (book.seriesName) parts.push(book.seriesPosition ? `${book.seriesName} #${book.seriesPosition}` : book.seriesName)
  return parts.filter(Boolean).join(' · ')
}
