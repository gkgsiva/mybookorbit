import { ref } from 'vue'
import { createEventHook } from '@vueuse/core'
import { api } from '@/lib/api'
import { collectionRequestError } from '../lib/collection-errors'
import { createCoalescedFetch, createRequestGeneration } from '@/lib/async'
import type {
  BookSelectionPayload,
  Collection,
  CollectionBooksAdded,
  CollectionDiscovery,
  CollectionDiscoveryPage,
  CollectionType,
  CoverAspectRatio,
  CreateCollectionPayload,
} from '@bookorbit/types'

const collections = ref<Collection[]>([])
const loaded = ref(false)
const loading = ref(false)
const error = ref<string | null>(null)
const listGeneration = createRequestGeneration()
const bookMembershipChanged = createEventHook<number>()

const loadCollectionList = createCoalescedFetch(async (): Promise<void> => {
  loading.value = true
  error.value = null
  const generation = listGeneration.current()
  try {
    const res = await api('/api/v1/collections')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const nextCollections: Collection[] = await res.json()
    if (!listGeneration.isCurrent(generation)) return
    collections.value = nextCollections
    loaded.value = true
  } catch (e: unknown) {
    if (!listGeneration.isCurrent(generation)) return
    error.value = e instanceof Error ? e.message : 'Failed to load collections'
  } finally {
    if (listGeneration.isCurrent(generation)) loading.value = false
  }
})

export function resetCollections(): void {
  listGeneration.invalidate()
  collections.value = []
  loaded.value = false
  loading.value = false
  error.value = null
  loadCollectionList.clear()
}

export function useCollections() {
  async function fetchCollections(): Promise<void> {
    if (loaded.value) return
    return loadCollectionList()
  }

  /** Forces a re-fetch after any in-flight list request finishes. */
  async function refreshCollections(): Promise<void> {
    return loadCollectionList()
  }

  async function fetchCollectionsWithMembership(selectionPayload: BookSelectionPayload): Promise<Collection[]> {
    const res = await api('/api/v1/collections/membership', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(selectionPayload),
    })
    if (!res.ok) throw new Error('Failed to fetch collections')
    return res.json()
  }

  async function createCollection(
    name: string,
    icon: string,
    description?: string,
    isPublic?: boolean,
    libraryId?: number,
    type?: CollectionType,
    authorId?: number,
    seriesId?: number,
    sourceName?: string,
  ): Promise<Collection> {
    const payload: CreateCollectionPayload = {
      name,
      icon,
      description,
      ...(isPublic !== undefined && { isPublic }),
      ...(libraryId !== undefined && { libraryId }),
      ...(type !== undefined && { type }),
      ...(authorId !== undefined && { authorId }),
      ...(seriesId !== undefined && { seriesId }),
      ...(sourceName !== undefined && { sourceName }),
    }
    const res = await api('/api/v1/collections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!res.ok) throw await collectionRequestError(res, 'Failed to create collection')
    const created: Collection = await res.json()
    collections.value = [...collections.value, created]
    return created
  }

  async function updateCollection(
    id: number,
    name: string,
    icon: string,
    syncToKobo?: boolean,
    isPublic?: boolean,
    coverAspectRatio?: CoverAspectRatio,
  ): Promise<Collection> {
    const res = await api(`/api/v1/collections/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        icon,
        ...(syncToKobo !== undefined && { syncToKobo }),
        ...(isPublic !== undefined && { isPublic }),
        ...(coverAspectRatio !== undefined && { coverAspectRatio }),
      }),
    })
    if (!res.ok) throw new Error('Failed to update collection')
    const updated: Collection = await res.json()
    collections.value = collections.value.map((c) => (c.id === id ? updated : c))
    return updated
  }

  async function updateCollectionFollowing(id: number, settings: { followingEnabled?: boolean; autoAddEnabled?: boolean }): Promise<Collection> {
    const res = await api(`/api/v1/collections/${id}/following`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    })
    if (!res.ok) throw new Error('Failed to update collection following')
    const updated: Collection = await res.json()
    collections.value = collections.value.map((collection) => (collection.id === id ? updated : collection))
    return updated
  }

  async function checkCollectionDiscoveries(id: number): Promise<{ outcome: string; discovered: number; autoAdded: number }> {
    const res = await api(`/api/v1/collections/${id}/discoveries/check`, { method: 'POST' })
    if (!res.ok) throw new Error('Failed to check for new books')
    return res.json()
  }

  async function fetchCollectionDiscoveries(
    id: number,
    status: CollectionDiscovery['status'] = 'pending',
    limit = 50,
    offset = 0,
  ): Promise<CollectionDiscoveryPage> {
    const query = new URLSearchParams({ status, limit: String(limit), offset: String(offset) })
    const res = await api(`/api/v1/collections/${id}/discoveries?${query}`)
    if (!res.ok) throw new Error('Failed to load discovered books')
    return res.json()
  }

  async function processCollectionDiscoveries(
    id: number,
    action: 'approve' | 'dismiss' | 'retry',
    discoveryIds: number[],
    confirmations?: Array<{ discoveryId: number; bookId?: number; separateFromBookIds?: number[] }>,
  ): Promise<{ added?: number; pending?: number; failed?: number; dismissed?: number }> {
    const res = await api(`/api/v1/collections/${id}/discoveries/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ discoveryIds, ...(confirmations?.length ? { confirmations } : {}) }),
    })
    if (!res.ok) throw new Error(`Failed to ${action} discoveries`)
    const result = await res.json()
    if (action !== 'dismiss' && result.added > 0) void bookMembershipChanged.trigger(id)
    return result
  }

  async function addBooksToCollection(collectionId: number, selectionPayload: BookSelectionPayload): Promise<CollectionBooksAdded> {
    const res = await api(`/api/v1/collections/${collectionId}/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(selectionPayload),
    })
    if (!res.ok) throw await collectionRequestError(res, 'Failed to add books to collection')
    const updated: CollectionBooksAdded = await res.json()
    collections.value = collections.value.map((c) => (c.id === collectionId ? updated : c))
    void bookMembershipChanged.trigger(collectionId)
    return updated
  }

  async function removeBooksFromCollection(collectionId: number, selectionPayload: BookSelectionPayload): Promise<Collection> {
    const res = await api(`/api/v1/collections/${collectionId}/books`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(selectionPayload),
    })
    if (!res.ok) throw new Error('Failed to remove books from collection')
    const updated: Collection = await res.json()
    collections.value = collections.value.map((c) => (c.id === collectionId ? updated : c))
    void bookMembershipChanged.trigger(collectionId)
    return updated
  }

  async function reorderCollections(order: { id: number; displayOrder: number }[]): Promise<void> {
    const res = await api('/api/v1/collections/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order }),
    })
    if (!res.ok) throw new Error('Failed to reorder collections')
  }

  async function deleteCollection(id: number): Promise<void> {
    const res = await api(`/api/v1/collections/${id}`, {
      method: 'DELETE',
    })
    if (!res.ok) throw new Error('Failed to delete collection')
    collections.value = collections.value.filter((collection) => collection.id !== id)
  }

  async function getCollectionLibraryAssignment(
    id: number,
    libraryId?: number,
  ): Promise<{
    legacyAssignmentRequired: boolean
    libraryId: number | null
    incompatibleBookCount: number
    incompatibleBookIds: number[]
    membershipLibraryIds: number[]
  }> {
    const query = libraryId ? `?libraryId=${libraryId}` : ''
    const res = await api(`/api/v1/collections/${id}/library-assignment${query}`)
    if (!res.ok) throw new Error('Failed to load library assignment')
    return res.json()
  }

  async function assignCollectionLibrary(id: number, libraryId: number, confirmRemoveIncompatible: boolean): Promise<Collection> {
    const res = await api(`/api/v1/collections/${id}/library-assignment`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ libraryId, confirmRemoveIncompatible }),
    })
    if (!res.ok) throw new Error('Failed to assign collection library')
    const updated: Collection = await res.json()
    collections.value = collections.value.map((collection) => (collection.id === id ? updated : collection))
    return updated
  }

  return {
    collections,
    loaded,
    loading,
    error,
    fetchCollections,
    refreshCollections,
    fetchCollectionsWithMembership,
    createCollection,
    updateCollection,
    updateCollectionFollowing,
    checkCollectionDiscoveries,
    fetchCollectionDiscoveries,
    processCollectionDiscoveries,
    addBooksToCollection,
    removeBooksFromCollection,
    onBookMembershipChanged: bookMembershipChanged.on,
    reorderCollections,
    deleteCollection,
    getCollectionLibraryAssignment,
    assignCollectionLibrary,
  }
}
