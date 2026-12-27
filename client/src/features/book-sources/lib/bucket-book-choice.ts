import type { BucketBook, BucketBookChoice } from '@bookorbit/types'

/** What to do with a book: let the server decide, make a new one, or add the file to this library book. */
export type Choice = 'auto' | 'new' | number

export function defaultChoice(book: BucketBook): Choice {
  if (book.state !== 'similar') return 'auto'
  return book.matches.find((match) => !match.hasFiles)?.bookId ?? 'new'
}

export function toPayload(workId: string, choice: Choice): BucketBookChoice {
  if (choice === 'auto') return { workId }
  return choice === 'new' ? { workId, separate: true } : { workId, bookId: choice }
}
