import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';

import type { MamRequest, MamSearch, MamSearchAnswer, MamTorrent } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { HelperMailbox } from '../cloud-storage/helper-mailbox.service';
import { ircQueryFor } from './book-irc.service';
import { BookSourcesAccess } from './book-sources-access.service';
import { formatRank, scoreFile, type MatchableBook } from './match-text';

const MAX_REMEMBERED = 200;
const GIVE_UP_MS = 3 * 60_000;
/** The helper looks for requests every few seconds, so silence this long means that it is not there. */
export const QUIET_MS = 30_000;

interface Search {
  bookId: number;
  userId: number;
  book: MatchableBook;
  startedAt: number;
  view: MamSearch;
}

/** The book itself first, then other titles; among equals the easier format, then more seeders. */
export function rankTorrents(book: MatchableBook, torrents: MamTorrent[]): MamTorrent[] {
  return torrents
    .map((torrent) => ({
      torrent,
      score: scoreFile(book, `${torrent.authors.join(' ')} ${torrent.title}`.replace(/[/\\.]/g, ' ')),
      format: Math.min(...torrent.formats.map((format) => formatRank(`x.${format}`)), formatRank('')),
    }))
    .sort((a, b) => b.score - a.score || a.format - b.format || b.torrent.seeders - a.torrent.seeders)
    .map(({ torrent }) => torrent);
}

/** Searches are kept in memory only: after a restart the client is told to search again. */
@Injectable()
export class MamSearchService {
  private readonly searches = new Map<string, Search>();

  constructor(
    private readonly access: BookSourcesAccess,
    private readonly mailbox: HelperMailbox,
  ) {}

  async start(bookId: number, query: string | undefined, user: RequestUser): Promise<MamSearch> {
    const { title, authors } = await this.access.book(bookId, user);
    this.access.assertMayAddFiles(user);
    const book = { title, authors };
    const wanted = query?.trim() || ircQueryFor(book);
    if (!wanted) throw new BadRequestException('Nothing to search for');
    const id = randomUUID();
    await this.mailbox.send(id, { kind: 'search', id, query: wanted } satisfies MamRequest);
    const view: MamSearch = { id, state: 'waiting', results: [], account: null, error: null, helperQuiet: false };
    this.searches.set(id, { bookId, userId: user.id, book, startedAt: Date.now(), view });
    if (this.searches.size > MAX_REMEMBERED) this.searches.delete(this.searches.keys().next().value!);
    return view;
  }

  private find(bookId: number, id: string, user: RequestUser): Search {
    const search = this.searches.get(id);
    if (!search || search.bookId !== bookId || search.userId !== user.id) throw new NotFoundException('This search is gone. Search again.');
    return search;
  }

  async get(bookId: number, id: string, user: RequestUser): Promise<MamSearch> {
    await this.access.book(bookId, user);
    const search = this.find(bookId, id, user);
    if (search.view.state !== 'waiting') return search.view;
    const waitedMs = Date.now() - search.startedAt;
    const answer = await this.mailbox.answer<MamSearchAnswer>(id);
    // Two polls can overlap; the first one to finish has the answer.
    if (search.view.state !== 'waiting') return search.view;
    if (answer) {
      search.view = {
        id,
        state: answer.error === null ? 'done' : 'error',
        results: rankTorrents(search.book, answer.torrents),
        account: answer.account,
        error: answer.error,
        helperQuiet: false,
      };
      await this.mailbox.clear(id);
    } else if (waitedMs > GIVE_UP_MS) {
      search.view = { ...search.view, state: 'error', error: 'The helper did not answer', helperQuiet: true };
      await this.mailbox.clear(id);
    } else {
      search.view = { ...search.view, helperQuiet: waitedMs > QUIET_MS };
    }
    return search.view;
  }

  torrent(bookId: number, searchId: string, torrentId: number, user: RequestUser): MamTorrent {
    const found = this.find(bookId, searchId, user).view.results.find((torrent) => torrent.id === torrentId);
    if (!found) throw new NotFoundException('This torrent is not in the search results');
    return found;
  }
}
