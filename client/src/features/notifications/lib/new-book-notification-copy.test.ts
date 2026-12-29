import { describe, expect, it } from 'vitest'
import { NotificationType, type FollowedBooksMeta } from '@bookorbit/types'

import { i18n } from '@/i18n'
import { newBookNotificationCopy } from './new-book-notification-copy'

const copy = (type: string, meta: Record<string, unknown> | null, message: string | null = null) =>
  newBookNotificationCopy({ type, meta, message }, i18n.global.t)

const found = (more: Partial<FollowedBooksMeta>) =>
  copy(NotificationType.FollowedBooksFound, {
    collectionId: 4,
    source: 'author',
    sourceName: 'Tana French',
    count: 1,
    titles: ['The Hunter'],
    publishedDate: null,
    ...more,
  })

describe('newBookNotificationCopy', () => {
  it('names a new book and the day it comes out', () => {
    expect(found({})).toEqual({ title: 'New book by Tana French', message: 'The Hunter' })
    expect(found({ publishedDate: '2020-03-03' })?.message).toBe('The Hunter')
    expect(found({ publishedDate: '2099-03-03' })?.message).toBe('The Hunter, out on March 3, 2099')
  })

  it('sums up several books of a series', () => {
    expect(found({ source: 'series', sourceName: 'Dublin', count: 3, titles: ['A', 'B'] })).toEqual({
      title: '3 new books in Dublin',
      message: 'A, B and 1 more',
    })
  })

  it('says how a download ended', () => {
    const meta = { bookId: 1, bookTitle: 'Dune' }
    expect(copy(NotificationType.BookDownloadReady, meta)).toEqual({ title: 'Ready to read: Dune', message: null })
    expect(copy(NotificationType.BookDownloadNeedsChoice, meta)).toEqual({
      title: 'Choose a file: Dune',
      message: 'The torrent holds several books.',
    })
    expect(copy(NotificationType.BookDownloadFailed, meta, 'no seeders')).toEqual({ title: 'Download failed: Dune', message: 'no seeders' })
  })

  it('leaves everything else to the server text', () => {
    expect(copy(NotificationType.ScanCompleted, { bookTitle: 'Dune' })).toBeNull()
    expect(copy(NotificationType.BookDownloadReady, {})).toBeNull()
    expect(copy(NotificationType.BookDownloadReady, null)).toBeNull()
    expect(found({ titles: [] })).toBeNull()
  })
})
