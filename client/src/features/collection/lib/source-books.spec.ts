import { describe, expect, it } from 'vitest'
import type { LibraryBookMatch, MetadataCandidate } from '@bookorbit/types'
import {
  commonSpelling,
  groupCandidates,
  groupItem,
  groupSourceBooks,
  onlineBook,
  otherSourceNames,
  sortSourceBooks,
  sourcePayload,
  suggestedMatch,
  type BookSource,
} from './source-books'

const mistborn: BookSource = { type: 'series', id: null, name: 'Mistborn' }
const sanderson: BookSource = { type: 'author', id: null, name: 'brandon sanderson' }

let nextId = 0
function candidate(overrides: Partial<MetadataCandidate>): MetadataCandidate {
  nextId += 1
  return { provider: 'google', providerId: `id-${nextId}`, authors: ['Brandon Sanderson'], ...overrides }
}

function match(overrides: Partial<LibraryBookMatch> = {}): LibraryBookMatch {
  return {
    bookId: 7,
    title: 'The Final Empire',
    authors: ['Brandon Sanderson'],
    seriesName: 'Mistborn',
    seriesIndex: '1',
    publishedYear: 2006,
    hasFiles: true,
    reasons: ['title', 'author'],
    confirmed: false,
    ...overrides,
  }
}

function only(candidates: MetadataCandidate[], source: BookSource) {
  const groups = groupCandidates(candidates, source)
  expect(groups).toHaveLength(1)
  return groups[0]!
}

describe('source books', () => {
  it('lists a book once however the providers write its title', () => {
    const titles = ['The Final Empire', 'Mistborn: The Final Empire', 'The Final Empire (Mistborn, #1)', 'The Final Empire: Mistborn Book One']
    const group = only(
      titles.map((title) => candidate({ title, seriesName: 'Mistborn', seriesIndex: '1' })),
      mistborn,
    )
    expect(group.candidates).toHaveLength(4)
  })

  it('keeps volumes apart that share the title of their series', () => {
    const groups = groupCandidates(
      ['1', '2', '1'].map((seriesIndex) => candidate({ title: 'Mistborn', seriesName: 'Mistborn', seriesIndex })),
      mistborn,
    )
    expect(groups.map((group) => group.candidates.length)).toEqual([2, 1])
    expect(groupCandidates([candidate({ title: 'Mistborn: Book 1' }), candidate({ title: 'Mistborn: Book 2' })], mistborn)).toHaveLength(2)
  })

  it('keeps only books by the author, and marks results that do not name the series', () => {
    expect(groupCandidates([candidate({ title: 'Other', authors: ['Someone Else'] })], sanderson)).toEqual([])
    expect(only([candidate({ title: 'Warbreaker' })], mistborn).namesSource).toBe(false)
  })

  it('adds the fullest result, with the ids of the others and the series that was chosen', () => {
    const group = only(
      [
        candidate({ title: 'The Final Empire', providerId: 'bare' }),
        candidate({
          title: 'The Final Empire',
          provider: 'goodreads',
          providerId: 'full',
          seriesName: 'Mistborn',
          seriesIndex: '1',
          isbn13: '9780765311788',
        }),
      ],
      mistborn,
    )
    expect(groupItem(group, mistborn, 3)).toMatchObject({
      libraryId: 3,
      isbns: ['9780765311788'],
      series: { name: 'Mistborn', position: '1' },
      providerIdentifiers: { google: 'bare', goodreads: 'full' },
      separateBook: true,
    })
  })

  it('shows the library copy with its files when title and author agree', () => {
    const group = only([candidate({ title: 'The Final Empire', seriesName: 'Mistborn', seriesIndex: '1' })], mistborn)
    const item = groupItem(group, mistborn, 3)
    expect(onlineBook(group, item, { matches: [match()] })).toMatchObject({ key: 'library:7', status: 'withFiles', bookId: 7, item: null })
    expect(onlineBook(group, item, { matches: [match({ hasFiles: false })] }).status).toBe('withoutFiles')
    expect(onlineBook(group, item, { matches: [] })).toMatchObject({ status: 'notInLibrary', bookId: null })
  })

  it('knows the library copy by its place in the series when the titles differ a little', () => {
    const group = only([candidate({ title: 'Mistborn: The Final Empire', seriesName: 'Mistborn', seriesIndex: '1' })], mistborn)
    const reasons = ['similar-title', 'author', 'series']
    expect(onlineBook(group, groupItem(group, mistborn, 3), { matches: [match({ reasons })] }).bookId).toBe(7)
  })

  it('does not store the series in the title', () => {
    const titles = ['The Final Empire (Mistborn, #1)', 'The Final Empire (Illustrated)']
    expect(titles.map((title) => groupItem(only([candidate({ title })], mistborn), mistborn, 3).title)).toEqual(['The Final Empire', titles[1]])
  })

  it('leaves uncertain matches to the reader', () => {
    const group = only([candidate({ title: 'The Final Empire', seriesName: 'Mistborn', seriesIndex: '1' })], mistborn)
    const item = groupItem(group, mistborn, 3)
    const other = onlineBook(group, item, { matches: [match({ seriesIndex: '2' })] })
    expect(other.status).toBe('similar')
    expect(suggestedMatch(other)).toBeNull()
    expect(suggestedMatch(onlineBook(group, item, { matches: [match({ reasons: ['similar-title', 'author'] })] }))).toBe(7)
  })

  it("takes an author's series from whichever result names it", () => {
    const group = only(
      [candidate({ title: 'Elantris', isbn13: '9780765311788' }), candidate({ title: 'Elantris', seriesName: 'Elantris Saga', seriesIndex: '1' })],
      sanderson,
    )
    expect(groupItem(group, sanderson, 3)).toMatchObject({ isbns: ['9780765311788'], series: { name: 'Elantris Saga', position: '1' } })
  })

  it("groups an author's books by series in reading order, with standalone books last", () => {
    const books = [
      { title: 'Warbreaker', seriesName: null, seriesIndex: null, bookId: null },
      { title: 'Caliban', seriesName: 'Expanse', seriesIndex: '2', bookId: null },
      { title: 'Skyward', seriesName: 'Skyward', seriesIndex: '1', bookId: null },
      { title: 'Leviathan', seriesName: 'The Expanse Series', seriesIndex: '1', bookId: 4 },
      { title: 'Late', seriesName: 'the expanse', seriesIndex: '10', bookId: null },
    ].map((book) => book as Parameters<typeof groupSourceBooks>[0][number])
    expect(groupSourceBooks(books).map(({ name, books: listed }) => [name, listed.map(({ title }) => title)])).toEqual([
      ['The Expanse Series', ['Leviathan', 'Caliban', 'Late']],
      ['Skyward', ['Skyward']],
      [null, ['Warbreaker']],
    ])
  })

  it("creates a new book under the library's spelling of its series", () => {
    const group = only([candidate({ title: 'Wind and Truth', seriesName: 'Stormlight Archive', seriesIndex: '5' })], sanderson)
    const added = onlineBook(group, groupItem(group, sanderson, 3), { matches: [] })
    const owned = { ...added, key: 'library:1', bookId: 1, item: null, seriesName: 'The Stormlight Archive', seriesIndex: '1' }
    const [series] = groupSourceBooks([added, owned])
    expect(series!.books.map(({ bookId, item }) => [bookId, item?.series])).toEqual([
      [1, undefined],
      [null, { name: 'The Stormlight Archive', position: '5' }],
    ])
  })

  it('sorts a series by number and an author by year', () => {
    const books = [
      { title: 'C', seriesIndex: '10', publishedYear: 2001 },
      { title: 'B', seriesIndex: null, publishedYear: null },
      { title: 'A', seriesIndex: '2', publishedYear: 2010 },
    ].map((values) => ({
      ...onlineBook({ key: values.title, candidates: [], namesSource: true }, groupItem(only([candidate({ title: 'x' })], sanderson), sanderson, 1), {
        matches: [],
      }),
      ...values,
    }))
    expect(sortSourceBooks(books, 'series').map(({ title }) => title)).toEqual(['A', 'C', 'B'])
    expect(sortSourceBooks(books, 'author').map(({ title }) => title)).toEqual(['C', 'A', 'B'])
  })

  it('takes the spelling of the providers and offers fuller names', () => {
    const candidates = [candidate({ title: 'A' }), candidate({ title: 'B' }), candidate({ title: 'C', authors: ['BRANDON SANDERSON'] })]
    expect(commonSpelling(candidates, sanderson)).toBe('Brandon Sanderson')
    expect(otherSourceNames(candidates, { ...sanderson, name: 'sanderson' })).toEqual(['Brandon Sanderson'])
    expect(otherSourceNames(candidates, sanderson)).toEqual([])
  })

  it('names a source the library does not have yet', () => {
    expect(sourcePayload(mistborn)).toEqual({ sourceName: 'Mistborn' })
    expect(sourcePayload({ ...mistborn, id: 4 })).toEqual({ seriesId: 4 })
    expect(sourcePayload({ ...sanderson, id: 5 })).toEqual({ authorId: 5 })
  })
})
