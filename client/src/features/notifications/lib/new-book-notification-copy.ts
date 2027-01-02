import { NotificationType, type FollowedBooksMeta } from '@bookorbit/types'

import { formatDate } from '@/i18n/formatters'

export interface NewBookNotificationCopy {
  title: string
  message: string | null
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Words new books of followed authors and series in the reader's locale. */
export function newBookNotificationCopy(
  notification: { type: string; meta: Record<string, unknown> | null },
  t: Translate,
): NewBookNotificationCopy | null {
  const { type, meta } = notification
  if (!meta || type !== NotificationType.FollowedBooksFound) return null
  return followedBooks(meta as Partial<FollowedBooksMeta>, t)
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
