import { describe, expect, it } from 'vitest'
import { AUTHOR_COLLECTION_DEFAULT_SORT, COLLECTION_DEFAULT_SORT, getCollectionDefaultSort, SERIES_COLLECTION_DEFAULT_SORT } from './sort-defaults'

describe('collection default sort', () => {
  it('keeps manual order for custom collections', () => {
    expect(getCollectionDefaultSort('custom')).toEqual(COLLECTION_DEFAULT_SORT)
  })

  it('groups author collections by series and book position', () => {
    expect(getCollectionDefaultSort('author')).toEqual(AUTHOR_COLLECTION_DEFAULT_SORT)
  })

  it('orders series collections by numeric position with unknown positions last', () => {
    expect(getCollectionDefaultSort('series')).toEqual(SERIES_COLLECTION_DEFAULT_SORT)
  })
})
