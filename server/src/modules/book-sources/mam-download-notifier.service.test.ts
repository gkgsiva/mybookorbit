import { MamDownloadNotifier } from './mam-download-notifier.service';

const DOWNLOAD = { bookId: 3, userId: 7, title: 'Dune [EPUB]' };

describe('MamDownloadNotifier', () => {
  const books = { findBook: vi.fn() };
  const notifications = { notify: vi.fn() };
  const notifier = new MamDownloadNotifier(books as never, notifications as never);

  beforeEach(() => {
    vi.resetAllMocks();
    books.findBook.mockResolvedValue({ title: 'Dune' });
  });

  it.each([
    ['ready', () => notifier.ready(DOWNLOAD), 'book_download_ready', 'Ready to read: Dune', undefined, '/book/3'],
    [
      'needsChoice',
      () => notifier.needsChoice(DOWNLOAD),
      'book_download_needs_choice',
      'Choose a file: Dune',
      'The torrent holds several books.',
      '/book/3/files',
    ],
    ['failed', () => notifier.failed(DOWNLOAD, 'no seeders'), 'book_download_failed', 'Download failed: Dune', 'no seeders', '/book/3/files'],
  ])('%s', async (_name, tell, type, title, message, actionUrl) => {
    await tell();
    expect(notifications.notify).toHaveBeenCalledWith({
      type,
      title,
      message,
      actionUrl,
      meta: { bookId: 3, bookTitle: 'Dune' },
      scope: { kind: 'user', userId: 7 },
    });
  });

  it('names the torrent and links nowhere when the book is gone, and never throws', async () => {
    books.findBook.mockResolvedValue(null);
    notifications.notify.mockRejectedValue(new Error('away'));
    await expect(notifier.failed(DOWNLOAD, 'Book 3 not found')).resolves.toBeUndefined();
    expect(notifications.notify.mock.calls[0]?.[0]).toMatchObject({ title: 'Download failed: Dune [EPUB]' });
    expect(notifications.notify.mock.calls[0]?.[0]).not.toHaveProperty('actionUrl');
  });
});
