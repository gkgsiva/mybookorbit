import { Injectable, Logger } from '@nestjs/common';
import { NotificationType } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { MamDownloadRow } from '../../db/cloud-schema';
import { NotificationService } from '../notification/notification.service';
import { BookSourcesRepository } from './book-sources.repository';

type Download = Pick<MamDownloadRow, 'bookId' | 'userId' | 'title'>;

/** Tells whoever asked for a download how it ended. A message that cannot be sent never fails the download. */
@Injectable()
export class MamDownloadNotifier {
  private readonly logger = new Logger(MamDownloadNotifier.name);

  constructor(
    private readonly books: BookSourcesRepository,
    private readonly notifications: NotificationService,
  ) {}

  ready(download: Download): Promise<void> {
    return this.tell(download, NotificationType.BookDownloadReady, 'Ready to read');
  }

  needsChoice(download: Download): Promise<void> {
    return this.tell(download, NotificationType.BookDownloadNeedsChoice, 'Choose a file', 'The torrent holds several books.');
  }

  failed(download: Download, error: string): Promise<void> {
    return this.tell(download, NotificationType.BookDownloadFailed, 'Download failed', error);
  }

  private async tell(download: Download, type: NotificationType, what: string, message?: string): Promise<void> {
    const { bookId, userId } = download;
    try {
      const book = await this.books.findBook(bookId);
      const bookTitle = book?.title ?? download.title;
      await this.notifications.notify({
        type,
        title: `${what}: ${bookTitle}`.slice(0, 255),
        message,
        ...(book ? { actionUrl: `/book/${bookId}${type === NotificationType.BookDownloadReady ? '' : '/files'}` } : {}),
        meta: { bookId, bookTitle },
        scope: { kind: 'user', userId },
      });
    } catch (err) {
      const errorClass = err instanceof Error ? err.name : 'Error';
      const error = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.warn(`[mam_download.notify] [fail] bookId=${bookId} userId=${userId} errorClass=${errorClass} error="${error}" - user not told`);
    }
  }
}
