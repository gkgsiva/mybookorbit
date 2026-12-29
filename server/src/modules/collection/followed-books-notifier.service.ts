import { Injectable, Logger } from '@nestjs/common';
import { NotificationType, type FollowedBooksMeta } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { NotificationService } from '../notification/notification.service';
import { CollectionRepository } from './collection.repository';
import { isFullDate } from './new-release';

const TITLES_SHOWN = 5;
const MAX_TITLE_LENGTH = 200;

export interface FoundBook {
  discoveryId: number;
  title: string;
  publishedDate: string | null;
}

interface FollowedSource {
  collectionId: number;
  userId: number;
  type: 'author' | 'series' | 'custom' | null;
  authorName: string | null;
  seriesName: string | null;
}

/** Tells the owner of a followed collection about new books. A message that cannot be sent never fails the check. */
@Injectable()
export class FollowedBooksNotifier {
  private readonly logger = new Logger(FollowedBooksNotifier.name);

  constructor(
    private readonly repo: CollectionRepository,
    private readonly notifications: NotificationService,
  ) {}

  /** One message per check, however many books it found. */
  async announce(source: FollowedSource, found: FoundBook[]): Promise<void> {
    if (found.length === 0) return;
    const { collectionId, userId } = source;
    try {
      const known = new Set(
        await this.repo.findKnownFromOtherCollections(
          userId,
          found.map((book) => book.discoveryId),
        ),
      );
      const news = found.filter((book) => !known.has(book.discoveryId));
      if (news.length === 0) return;
      const meta = describe(source, news);
      await this.notifications.notify({
        type: NotificationType.FollowedBooksFound,
        ...englishText(meta),
        actionUrl: `/collection/${collectionId}`,
        meta: { ...meta },
        scope: { kind: 'user', userId },
      });
    } catch (err) {
      const errorClass = err instanceof Error ? err.name : 'Error';
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.warn(
        `[collection.discovery.notify] [fail] collectionId=${collectionId} userId=${userId} errorClass=${errorClass} error="${error}" - user not told`,
      );
    }
  }
}

function describe(source: FollowedSource, news: FoundBook[]): FollowedBooksMeta {
  const [first] = news;
  const isAuthor = source.type === 'author';
  return {
    collectionId: source.collectionId,
    source: isAuthor ? 'author' : 'series',
    sourceName: (isAuthor ? source.authorName : source.seriesName) ?? '',
    count: news.length,
    titles: news.slice(0, TITLES_SHOWN).map((book) => book.title.slice(0, MAX_TITLE_LENGTH)),
    publishedDate: news.length === 1 && isFullDate(first?.publishedDate) ? first.publishedDate.slice(0, 10) : null,
  };
}

/** For phone notifications; the app words the same facts in the reader's language. */
function englishText({ source, sourceName, count, titles, publishedDate }: FollowedBooksMeta): { title: string; message: string } {
  const where = `${source === 'author' ? 'by' : 'in'} ${sourceName}`;
  const title = `${count === 1 ? 'New book' : `${count} new books`} ${where}`.slice(0, 255);
  if (publishedDate && Date.parse(publishedDate) > Date.now()) {
    const date = new Date(publishedDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return { title, message: `${titles[0]}, out on ${date}` };
  }
  const more = count - titles.length;
  return { title, message: `${titles.join(', ')}${more > 0 ? ` and ${more} more` : ''}` };
}
