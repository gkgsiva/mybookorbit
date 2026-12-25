import { ref } from 'vue'
import type { Collection } from '@bookorbit/types'
import { api } from '@/lib/api'
import { collectionSourceIds } from '../lib/provider-book'
import type { SourceBook } from '../lib/source-books'
import { useCollections } from './useCollections'

const LIBRARY_BATCH_SIZE = 100
/** Small, because the server fetches the cover of each new book before it answers. */
const NEW_BOOK_BATCH_SIZE = 3
const NEW_BOOK_CONCURRENCY = 2

/** A chosen book, and the library book to use for it when it is not a new one. */
export type ChosenBook = { book: SourceBook; bookId: number | null }

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size))
}

/** Puts chosen books in a collection: the library's own as they are, the rest as new books without files. */
export function useAddSourceBooks() {
  const { addBooksToCollection } = useCollections()
  const total = ref(0)
  const done = ref(0)
  const failed = ref<ChosenBook[]>([])

  async function addNewBooks(collection: Collection, batch: ChosenBook[]) {
    try {
      const response = await api(`/api/v1/collections/${collection.id}/discover-books`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ libraryId: collection.libraryId, ...collectionSourceIds(collection), items: batch.map(({ book }) => book.item) }),
      })
      if (!response.ok) throw new Error('Failed to add books')
      const { unresolvedItems } = (await response.json()) as { unresolvedItems: number[] }
      failed.value.push(...unresolvedItems.flatMap((index) => batch[index] ?? []))
    } catch {
      failed.value.push(...batch)
    }
    done.value += batch.length
  }

  async function addLibraryBooks(collection: Collection, batch: ChosenBook[]) {
    try {
      await addBooksToCollection(collection.id, { bookIds: [...new Set(batch.map(({ bookId }) => bookId!))] })
    } catch {
      failed.value.push(...batch)
    }
    done.value += batch.length
  }

  async function addAll(collection: Collection, chosen: ChosenBook[]) {
    total.value = chosen.length
    done.value = 0
    failed.value = []
    for (const batch of chunk(
      chosen.filter(({ bookId }) => bookId !== null),
      LIBRARY_BATCH_SIZE,
    )) {
      await addLibraryBooks(collection, batch)
    }
    const newBooks = chunk(
      chosen.filter(({ bookId }) => bookId === null),
      NEW_BOOK_BATCH_SIZE,
    )
    for (const batches of chunk(newBooks, NEW_BOOK_CONCURRENCY)) await Promise.all(batches.map((batch) => addNewBooks(collection, batch)))
  }

  return { total, done, failed, addAll }
}
