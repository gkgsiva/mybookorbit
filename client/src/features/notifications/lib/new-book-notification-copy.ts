import { NotificationType, type FollowedBooksMeta } from '@bookorbit/types'

import { formatDate } from '@/i18n/formatters'

export interface NewBookNotificationCopy {
  title: string
  message: string | null
}

type Translate = (key: string, values?: Record<string, unknown>) => string

const DOWNLOAD_TITLES: Partial<Record<string, string>> = {
  [NotificationType.BookDownloadReady]: 'readyTitle',
  [NotificationType.BookDownloadNeedsChoice]: 'needsChoiceTitle',
  [NotificationType.BookDownloadFailed]: 'failedTitle',
}

/** Words new books of followed authors and series, and finished downloads, in the reader's locale. */
export function newBookNotificationCopy(
  notification: { type: string; message: string | null; meta: Record<string, unknown> | null },
  t: Translate,
): NewBookNotificationCopy | null {
  const { type, message, meta } = notification
  if (!meta) return null
  if (type === NotificationType.FollowedBooksFound) return followedBooks(meta as Partial<FollowedBooksMeta>, t)

  const titleKey = DOWNLOAD_TITLES[type]
  if (!titleKey || typeof meta.bookTitle !== 'string') return null
  return {
    title: t(`notifications.bookDownloads.${titleKey}`, { title: meta.bookTitle }),
    message: type === NotificationType.BookDownloadNeedsChoice ? t('notifications.bookDownloads.needsChoiceMessage') : message,
  }
}

function followedBooks(meta: Partial<FollowedBooksMeta>, t: Translate): NewBookNotificationCopy | null {
  const { source, sourceName, count, titles, publishedDate } = meta
  if (!sourceName || !count || !titles?.length) return null
  const title = t(`notifications.followedBooks.${source === 'author' ? 'authorTitle' : 'seriesTitle'}`, { name: sourceName, count })
  if (publishedDate && Date.parse(publishedDate) > Date.now()) {
    const date = formatDate(new Date(publishedDate), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    return { title, message: t('notifications.followedBooks.comingOut', { title: titles[0], date }) }
  }
  const more = count - titles.length
  const list = titles.join(', ')
  return { title, message: more > 0 ? t('notifications.followedBooks.andMore', { titles: list, count: more }) : list }
}
