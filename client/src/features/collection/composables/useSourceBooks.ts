import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { BookCard, LibraryBookMatches, MetadataCandidate } from '@bookorbit/types'
import { fetchAuthorBooks } from '@/features/author/api/author'
import { useMetadataSearch } from '@/features/book/composables/useMetadataSearch'
import { fetchSeriesBooks } from '@/features/series/api/series'
import { api } from '@/lib/api'
import {
  commonSpelling,
  groupCandidates,
  groupItem,
  libraryBook,
  onlineBook,
  otherSourceNames,
  sortSourceBooks,
  uniqueCandidates,
  type BookSource,
  type SourceBook,
} from '../lib/source-books'

const LIBRARY_PAGE_SIZE = 100
const MATCH_BATCH_SIZE = 50
const RESULTS_PER_PROVIDER = 20
/** Results arrive one by one; they are matched against the library in rounds. */
const MATCH_DELAY_MS = 1_000

async function fetchLibraryPage(source: BookSource & { id: number }, libraryId: number, page: number): Promise<{ items: BookCard[]; total: number }> {
  const params = { page, size: LIBRARY_PAGE_SIZE, order: 'asc', libraryId } as const
  return source.type === 'author'
    ? fetchAuthorBooks(source.id, { ...params, sort: 'publishedYear' })
    : fetchSeriesBooks(source.id, { ...params, sort: 'seriesIndex' })
}

/** The books of an author or series: the library's own, then those providers know, each checked against the library. */
export function useSourceBooks() {
  const { results, providers, interruptedProviders, isStreaming, loadProviders, search, cancel } = useMetadataSearch()
  const source = shallowRef<BookSource | null>(null)
  const libraryId = ref<number | null>(null)
  const libraryCards = shallowRef<BookCard[]>([])
  const libraryTotal = ref(0)
  const libraryPage = ref(0)
  const libraryLoading = ref(false)
  const libraryFailed = ref(false)
  const candidates = shallowRef<MetadataCandidate[]>([])
  const matches = shallowRef(new Map<string, LibraryBookMatches>())
  const matching = ref(false)
  const matchFailed = ref(false)
  const providersReady = ref(false)
  let run = 0
  let matchTimer: ReturnType<typeof setTimeout> | null = null

  const groups = computed(() => (source.value ? groupCandidates(candidates.value, source.value) : []))
  const checkedBooks = computed(() => {
    const current = source.value
    const library = libraryId.value
    if (!current || library === null) return []
    return groups.value.flatMap((group) => {
      const found = matches.value.get(group.key)
      return found ? [{ namesSource: group.namesSource, book: onlineBook(group, groupItem(group, current, library), found) }] : []
    })
  })
  const books = computed(() => {
    const byKey = new Map<string, SourceBook>()
    for (const { namesSource, book } of checkedBooks.value) if (namesSource && !byKey.has(book.key)) byKey.set(book.key, book)
    for (const card of libraryCards.value) byKey.set(`library:${card.id}`, libraryBook(card))
    return source.value ? sortSourceBooks([...byKey.values()], source.value.type) : []
  })
  /** Results of a series search that do not say which series they are in. */
  const unnamedBooks = computed(() => {
    const listed = new Set(books.value.map((book) => book.key))
    const byKey = new Map(checkedBooks.value.filter(({ book }) => !listed.has(book.key)).map(({ book }) => [book.key, book]))
    return source.value ? sortSourceBooks([...byKey.values()], source.value.type) : []
  })
  const otherNames = computed(() => (source.value ? otherSourceNames(candidates.value, source.value) : []))
  const searching = computed(() => isStreaming.value || matching.value)
  const hasMoreLibraryBooks = computed(() => (libraryPage.value + 1) * LIBRARY_PAGE_SIZE < libraryTotal.value)

  async function loadLibrary(page: number) {
    const current = source.value
    if (!current || current.id === null || libraryId.value === null) return
    const started = run
    libraryLoading.value = true
    libraryFailed.value = false
    try {
      const result = await fetchLibraryPage({ ...current, id: current.id }, libraryId.value, page)
      if (started !== run) return
      libraryCards.value = page === 0 ? result.items : [...libraryCards.value, ...result.items]
      libraryTotal.value = result.total
      libraryPage.value = page
    } catch {
      if (started === run) libraryFailed.value = true
    } finally {
      if (started === run) libraryLoading.value = false
    }
  }

  async function matchNewGroups() {
    const current = source.value
    const library = libraryId.value
    if (matching.value || !current || library === null) return
    const started = run
    matching.value = true
    matchFailed.value = false
    try {
      for (;;) {
        const batch = groups.value.filter((group) => !matches.value.has(group.key)).slice(0, MATCH_BATCH_SIZE)
        if (batch.length === 0) break
        const response = await api('/api/v1/collections/match-books', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ libraryId: library, items: batch.map((group) => groupItem(group, current, library)) }),
        })
        if (!response.ok) throw new Error('Failed to match books')
        const found = (await response.json()) as LibraryBookMatches[]
        if (started !== run) return
        matches.value = new Map([...matches.value, ...batch.map((group, index) => [group.key, found[index] ?? { matches: [] }] as const)])
      }
    } catch {
      if (started === run) matchFailed.value = true
    } finally {
      if (started === run) matching.value = false
    }
  }

  function clearMatchTimer() {
    if (matchTimer) clearTimeout(matchTimer)
    matchTimer = null
  }

  async function takeResults() {
    clearMatchTimer()
    if (results.value.length > 0) candidates.value = uniqueCandidates([...candidates.value, ...results.value])
    await matchNewGroups()
  }

  watch(
    () => results.value.length,
    (count) => {
      if (count > 0 && !matchTimer) matchTimer = setTimeout(() => void takeResults(), MATCH_DELAY_MS)
    },
  )

  async function searchOnline(title?: string) {
    const current = source.value
    if (!current) return
    const started = run
    if (!providersReady.value) {
      try {
        await loadProviders()
      } catch {
        // No providers: the library's own books can still be chosen.
      }
      if (started !== run) return
      providersReady.value = true
    }
    if (providers.value.length === 0) return
    const terms = current.type === 'author' ? { author: current.name, ...(title ? { title } : {}) } : { title: title ?? current.name }
    await search({ ...terms, resultsPerProvider: RESULTS_PER_PROVIDER })
    if (started === run) await takeResults()
  }

  function reset() {
    run += 1
    cancel()
    clearMatchTimer()
    source.value = null
    libraryCards.value = []
    libraryTotal.value = 0
    libraryPage.value = 0
    libraryLoading.value = false
    libraryFailed.value = false
    candidates.value = []
    matches.value = new Map()
    matching.value = false
    matchFailed.value = false
  }

  async function open(nextSource: BookSource, nextLibraryId: number) {
    reset()
    source.value = nextSource
    libraryId.value = nextLibraryId
    await Promise.all([loadLibrary(0), searchOnline()])
  }

  function loadMoreLibraryBooks() {
    return loadLibrary(libraryPage.value + 1)
  }

  function retryLibrary() {
    return loadLibrary(libraryCards.value.length > 0 ? libraryPage.value + 1 : 0)
  }

  /** The source to create the collection with, spelled as the providers spell it when it is new. */
  function resolvedSource(): BookSource | null {
    if (!source.value || source.value.id !== null) return source.value
    return { ...source.value, name: commonSpelling(candidates.value, source.value) }
  }

  onScopeDispose(clearMatchTimer)

  return {
    source,
    books,
    unnamedBooks,
    otherNames,
    providers,
    providersReady,
    interruptedProviders,
    searching,
    libraryLoading,
    libraryFailed,
    libraryTotal,
    hasMoreLibraryBooks,
    matchFailed,
    open,
    reset,
    searchOnline,
    loadMoreLibraryBooks,
    retryLibrary,
    retryMatching: matchNewGroups,
    resolvedSource,
  }
}
