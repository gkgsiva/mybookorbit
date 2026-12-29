import { fetchFileProgress } from '@/lib/reading-progress'
import { copyMarks } from './offline-marks'
import { keepBookOffline, type OfflineBook, type OfflineBookInput } from './offline-books'

/** Keeps a book together with its reading position, bookmarks and highlights, so its first offline opening shows them. */
export async function keepBookWithPosition(input: OfflineBookInput, options: { signal?: AbortSignal } = {}): Promise<OfflineBook> {
  const book = await keepBookOffline(input, options)
  await fetchFileProgress(input.fileId).catch(() => null)
  await copyMarks(book).catch(() => {})
  return book
}
