import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createReadStream } from 'fs';

import type { IrcJobView } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { IrcDownloadService } from '../irc-download/irc-download.service';
import type { IrcResult } from '../irc-download/irc-results';
import { UploadService } from '../upload/upload.service';
import { BookSourcesAccess } from './book-sources-access.service';
import { scoreFile, type MatchableBook } from './match-text';

/** Author and title for the search bot, without punctuation or a long subtitle. */
export function ircQueryFor(book: MatchableBook): string {
  let title = book.title.replace(/\s*\([^()]*\)/g, '');
  const split = /^(.*?)\s*:\s*(.+)$/.exec(title);
  if (split && split[1] && split[2].split(/\s+/).length > 4) title = split[1];
  return [book.authors[0] ?? '', title]
    .join(' ')
    .replace(/[[\](){}:;,!?"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 0 to 10 for a result named like the book, or null when it is another book. */
export function ircMatchOf(book: MatchableBook): (entry: IrcResult) => number | null {
  return (entry) => {
    const score = scoreFile(book, entry.title.replace(/[/\\]/g, ' '));
    return score > 0 ? score / 10 : null;
  };
}

/** Searches IRC for a book and adds the file you pick to it. */
@Injectable()
export class BookIrcService {
  constructor(
    private readonly access: BookSourcesAccess,
    private readonly irc: IrcDownloadService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private tag(bookId: number): string {
    return `book:${bookId}`;
  }

  async search(bookId: number, query: string | undefined, user: RequestUser): Promise<IrcJobView> {
    const { title, authors } = await this.access.book(bookId, user);
    this.access.assertMayAddFiles(user);
    const wanted = { title, authors };
    const q = query?.trim() || ircQueryFor(wanted);
    if (!q) throw new BadRequestException('Nothing to search for');
    return this.irc.search(q, user.id, this.tag(bookId), { ...wanted, matchOf: ircMatchOf(wanted) });
  }

  async job(bookId: number, jobId: string, user: RequestUser): Promise<IrcJobView> {
    await this.access.book(bookId, user);
    if (this.irc.tagOf(jobId, user.id) !== this.tag(bookId)) throw new NotFoundException('This IRC job is for another book');
    return this.irc.get(jobId, user.id);
  }

  async download(bookId: number, searchJobId: string, index: number, user: RequestUser): Promise<IrcJobView> {
    await this.access.book(bookId, user);
    this.access.assertMayAddFiles(user);
    const tag = this.tag(bookId);
    if (this.irc.tagOf(searchJobId, user.id) !== tag) throw new NotFoundException('This search is for another book');
    return this.irc.download(searchJobId, index, user.id, tag, async (filePath, fileName) => {
      await this.moduleRef.get(UploadService, { strict: false }).addFileToBook(bookId, fileName, createReadStream(filePath), user);
    });
  }
}
