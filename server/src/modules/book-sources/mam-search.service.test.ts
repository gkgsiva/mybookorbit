import { BadRequestException, NotFoundException } from '@nestjs/common';

import type { MamTorrent } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { HelperMailbox } from '../cloud-storage/helper-mailbox.service';
import type { BookSourcesAccess } from './book-sources-access.service';
import { MamSearchService, rankTorrents } from './mam-search.service';

const dune = { title: 'Dune', authors: ['Frank Herbert'] };
const user = { id: 7 } as RequestUser;

function torrent(id: number, title: string, more: Partial<MamTorrent> = {}): MamTorrent {
  return { id, title, authors: ['Frank Herbert'], formats: ['epub'], seeders: 1, ...more } as MamTorrent;
}

describe('rankTorrents', () => {
  it('puts the book first, then the easier format, then more seeders', () => {
    const ranked = rankTorrents(dune, [
      torrent(1, 'Children of Dune'),
      torrent(2, 'Dune', { formats: ['pdf'] }),
      torrent(3, 'Dune', { seeders: 5 }),
      torrent(4, 'Dune', { seeders: 9 }),
      torrent(5, 'Emma', { authors: ['Jane Austen'], formats: [] }),
    ]);
    expect(ranked.map(({ id }) => id)).toEqual([4, 3, 2, 1, 5]);
  });
});

describe('MamSearchService', () => {
  const access = { book: vi.fn(), assertMayAddFiles: vi.fn() };
  const mailbox = { send: vi.fn(), answer: vi.fn(), clear: vi.fn() };
  let service: MamSearchService;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    access.book.mockResolvedValue(dune);
    mailbox.answer.mockResolvedValue(null);
    service = new MamSearchService(access as unknown as BookSourcesAccess, mailbox as unknown as HelperMailbox);
  });
  afterEach(() => vi.useRealTimers());

  it('asks the helper, and gives its answer once it is there', async () => {
    const { id } = await service.start(1, undefined, user);
    expect(mailbox.send).toHaveBeenCalledWith(id, { kind: 'search', id, query: 'Frank Herbert Dune' });
    expect(await service.get(1, id, user)).toMatchObject({ state: 'waiting', helperQuiet: false });

    mailbox.answer.mockResolvedValue({ error: null, torrents: [torrent(3, 'Dune')], account: null });
    expect(await service.get(1, id, user)).toMatchObject({ state: 'done', results: [{ id: 3 }] });
    expect(mailbox.clear).toHaveBeenCalledWith(id);
    mailbox.answer.mockClear();
    await service.get(1, id, user);
    expect(mailbox.answer).not.toHaveBeenCalled();
    expect(service.torrent(1, id, 3, user).title).toBe('Dune');
    expect(() => service.torrent(1, id, 4, user)).toThrow(NotFoundException);
  });

  it('passes on what went wrong', async () => {
    const { id } = await service.start(1, 'x', user);
    mailbox.answer.mockResolvedValue({ error: 'refused', torrents: [], account: null });
    expect(await service.get(1, id, user)).toMatchObject({ state: 'error', error: 'refused' });
  });

  it('notices a helper that does not answer, and gives up in the end', async () => {
    const { id } = await service.start(1, 'x', user);
    vi.advanceTimersByTime(40_000);
    expect(await service.get(1, id, user)).toMatchObject({ state: 'waiting', helperQuiet: true });
    vi.advanceTimersByTime(180_000);
    expect(await service.get(1, id, user)).toMatchObject({ state: 'error', helperQuiet: true });
    expect(mailbox.clear).toHaveBeenCalledWith(id);
  });

  it('keeps a search to its book and user, and forgets the oldest', async () => {
    const { id } = await service.start(1, 'x', user);
    await expect(service.get(2, id, user)).rejects.toThrow(NotFoundException);
    await expect(service.get(1, id, { id: 8 } as RequestUser)).rejects.toThrow(NotFoundException);
    for (let i = 0; i < 200; i += 1) await service.start(1, 'x', user);
    await expect(service.get(1, id, user)).rejects.toThrow('Search again');
  });

  it('needs something to search for', async () => {
    access.book.mockResolvedValue({ title: '', authors: [] });
    await expect(service.start(1, ' ', user)).rejects.toThrow(BadRequestException);
  });
});
