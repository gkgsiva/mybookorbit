import { FollowedBooksNotifier, type FoundBook } from './followed-books-notifier.service';

const AUTHOR = { collectionId: 4, userId: 1, type: 'author', authorName: 'Tana French', seriesName: null } as const;
const book = (discoveryId: number, title: string, publishedDate: string | null = null): FoundBook => ({ discoveryId, title, publishedDate });

describe('FollowedBooksNotifier', () => {
  const repo = { findKnownFromOtherCollections: vi.fn() };
  const notifications = { notify: vi.fn() };
  const notifier = new FollowedBooksNotifier(repo as never, notifications as never);

  beforeEach(() => {
    vi.resetAllMocks();
    repo.findKnownFromOtherCollections.mockResolvedValue([]);
  });

  it('says which book it is and when it comes out', async () => {
    await notifier.announce(AUTHOR, [book(1, 'The Hunter', '2099-03-03')]);
    expect(notifications.notify).toHaveBeenCalledWith({
      type: 'followed_books_found',
      title: 'New book by Tana French',
      message: 'The Hunter, out on 3 March 2099',
      actionUrl: '/collection/4',
      meta: { collectionId: 4, source: 'author', sourceName: 'Tana French', count: 1, titles: ['The Hunter'], publishedDate: '2099-03-03' },
      scope: { kind: 'user', userId: 1 },
    });
  });

  it('sums up several books of a series in one message', async () => {
    const books = Array.from({ length: 7 }, (_, index) => book(index, `Book ${index + 1}`, '2026-01-01'));
    await notifier.announce({ ...AUTHOR, type: 'series', authorName: null, seriesName: 'Dublin Murder Squad' }, books);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ title: '7 new books in Dublin Murder Squad', message: 'Book 1, Book 2, Book 3, Book 4, Book 5 and 2 more' }),
    );
  });

  it('leaves out books that another collection found first', async () => {
    repo.findKnownFromOtherCollections.mockResolvedValue([1]);
    await notifier.announce(AUTHOR, [book(1, 'Known'), book(2, 'Fresh')]);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ message: 'Fresh' }));
    await notifier.announce(AUTHOR, [book(1, 'Known')]);
    await notifier.announce(AUTHOR, []);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('never fails the check', async () => {
    notifications.notify.mockRejectedValue(new Error('database away'));
    await expect(notifier.announce(AUTHOR, [book(1, 'The Hunter')])).resolves.toBeUndefined();
  });
});
