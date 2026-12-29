import { describe, expect, it } from 'vitest'
import type { BookCard } from '@bookorbit/types'
import { seriesSections } from './series-sections'

function book(id: number, seriesId: number | null, seriesName: string | null): BookCard {
  return { id, seriesId, seriesName, files: [] } as unknown as BookCard
}

const books = [book(1, 7, 'Mistborn'), book(2, 7, 'Mistborn'), book(3, 8, 'Stormlight'), book(4, null, null), book(5, null, ' ')]

function summary(collapsed: boolean) {
  return seriesSections(books, collapsed).map(({ kind, seriesId, name, books: listed }) => [kind, seriesId, name, listed.map(({ id }) => id)])
}

describe('seriesSections', () => {
  it('makes one section per series and keeps books outside a series together', () => {
    expect(summary(false)).toEqual([
      ['series', 7, 'Mistborn', [1, 2]],
      ['series', 8, 'Stormlight', [3]],
      ['standalone', null, null, [4, 5]],
    ])
  })

  it('only parts series cards from standalone books when series are collapsed', () => {
    expect(summary(true)).toEqual([
      ['allSeries', null, null, [1, 2, 3]],
      ['standalone', null, null, [4, 5]],
    ])
  })

  it('keeps two series that share a name apart', () => {
    expect(seriesSections([book(1, 7, 'Origins'), book(2, 9, 'Origins')], false)).toHaveLength(2)
  })
})
