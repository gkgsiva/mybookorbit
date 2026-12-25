import { fetchFileProgress } from '@/lib/reading-progress'
import { keepBookOffline, type OfflineBook, type OfflineBookInput } from './offline-books'

/** Keeps a book together with its reading position, so its first offline opening is at the right page. */
export async function keepBookWithPosition(input: OfflineBookInput, options: { signal?: AbortSignal } = {}): Promise<OfflineBook> {
  const book = await keepBookOffline(input, options)
  await fetchFileProgress(input.fileId).catch(() => null)
  return book
}
