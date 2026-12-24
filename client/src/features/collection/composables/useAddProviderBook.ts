import { reactive } from 'vue'
import type { Collection, MetadataCandidate } from '@bookorbit/types'
import { candidateKey } from '@/features/book/lib/metadata-match'
import { api } from '@/lib/api'
import { collectionSourceIds, providerBookItem } from '../lib/provider-book'

/**
 * `similar` is a book that looks like one already in the library, which the reader can still add as
 * its own book; `duplicate` is one the server will not add even then.
 */
export type AddProviderBookState = 'adding' | 'added' | 'existing' | 'similar' | 'duplicate' | 'failed'

type DiscoverBooksResult = { added: number; reused: number; alreadyInCollection: number; failed: number; ambiguous: number }

function post(path: string, body: unknown): Promise<Response> {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

type ProviderBookItem = ReturnType<typeof providerBookItem> & { confirmAmbiguous?: boolean }

async function addToLibrary(item: ProviderBookItem): Promise<AddProviderBookState> {
  const response = await post('/api/v1/books/metadata-only', item)
  const body = (await response.json().catch(() => null)) as { outcome?: string; errorCode?: string } | null
  if (response.ok) return body?.outcome === 'reused' ? 'existing' : 'added'
  return body?.errorCode === 'AMBIGUOUS_METADATA_ONLY_BOOK' ? 'similar' : 'failed'
}

async function addToCollection(item: ProviderBookItem, collection: Collection): Promise<AddProviderBookState> {
  const response = await post(`/api/v1/collections/${collection.id}/discover-books`, {
    libraryId: item.libraryId,
    ...collectionSourceIds(collection),
    items: [item],
  })
  if (!response.ok) return 'failed'
  const result = (await response.json()) as DiscoverBooksResult
  if (result.ambiguous) return 'similar'
  if (result.failed) return 'failed'
  return result.alreadyInCollection ? 'existing' : 'added'
}

/**
 * Adds provider results as books without files, to a library or to one of its collections, and keeps
 * how each one went. Adding a `similar` one again confirms it as a separate book.
 */
export function useAddProviderBook() {
  const states = reactive(new Map<string, AddProviderBookState>())

  function stateOf(candidate: MetadataCandidate): AddProviderBookState | null {
    return states.get(candidateKey(candidate)) ?? null
  }

  async function add(candidate: MetadataCandidate, libraryId: number, collection?: Collection | null): Promise<AddProviderBookState> {
    const key = candidateKey(candidate)
    const confirmed = states.get(key) === 'similar'
    const item: ProviderBookItem = { ...providerBookItem(candidate, libraryId), ...(confirmed ? { confirmAmbiguous: true } : {}) }
    states.set(key, 'adding')
    let state: AddProviderBookState
    try {
      state = await (collection ? addToCollection(item, collection) : addToLibrary(item))
      if (confirmed && state === 'similar') state = 'duplicate'
    } catch {
      state = 'failed'
    }
    states.set(key, state)
    return state
  }

  function reset() {
    states.clear()
  }

  return { stateOf, add, reset }
}
