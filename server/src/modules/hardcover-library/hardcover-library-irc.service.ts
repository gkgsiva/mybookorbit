import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createReadStream } from 'fs';

import type { IrcJobView } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { IrcDownloadService, type IrcBook } from '../irc-download/irc-download.service';
import type { IrcResult } from '../irc-download/irc-results';
import { UploadService } from '../upload/upload.service';
import { HardcoverLibraryRepository } from './hardcover-library.repository';
import { HardcoverLibraryService } from './hardcover-library.service';
import { scoreFile } from './match-text';

/** Author and title for the search bot, without punctuation or a long subtitle. Ported from the Library app. */
export function ircQueryFor(book: { title: string; authors: string[] }): string {
  let title = book.title.replace(/\s*\([^()]*\)/g, '');
  const split = /^(.*?)\s*:\s*(.+)$/.exec(title);
  if (split && split[1] && split[2]!.split(/\s+/).length > 4) title = split[1];
  return [book.authors[0] ?? '', title]
    .join(' ')
    .replace(/[[\](){}:;,!?"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 0 to 10 for a result named like the book, or null when it is another book. */
export function ircMatchOf(book: { title: string; authors: string[] }): (entry: IrcResult) => number | null {
  return (entry) => {
    const score = scoreFile(book, entry.title.replace(/[/\\]/g, ' '));
    return score > 0 ? score / 10 : null;
  };
}

/** Searches IRC for a Hardcover book that has no file, and adds the file you pick to the book. */
@Injectable()
export class HardcoverLibraryIrcService {
  constructor(
    private readonly repo: HardcoverLibraryRepository,
    private readonly service: HardcoverLibraryService,
    private readonly irc: IrcDownloadService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private tag(libraryId: number, bookId: number): string {
    return `hardcover-library:${libraryId}:${bookId}`;
  }

  private async book(libraryId: number, bookId: number, user: RequestUser) {
    await this.service.owned(libraryId, user);
    const book = await this.repo.findBook(bookId);
    if (!book || book.libraryId !== libraryId) throw new NotFoundException(`Book ${bookId} is not in this Hardcover library`);
    return book;
  }

  async search(libraryId: number, bookId: number, query: string | undefined, user: RequestUser): Promise<IrcJobView> {
    const book = await this.book(libraryId, bookId, user);
    const wanted = { title: book.title, authors: book.authors };
    const q = query?.trim() || ircQueryFor(wanted);
    if (!q) throw new BadRequestException('Nothing to search for');
    const ircBook: IrcBook = { ...wanted, matchOf: ircMatchOf(wanted) };
    return this.irc.search(q, user.id, this.tag(libraryId, bookId), ircBook);
  }

  async job(libraryId: number, bookId: number, jobId: string, user: RequestUser): Promise<IrcJobView> {
    await this.book(libraryId, bookId, user);
    if (this.irc.tagOf(jobId, user.id) !== this.tag(libraryId, bookId)) throw new NotFoundException('This IRC job is for another book');
    return this.irc.get(jobId, user.id);
  }

  async download(libraryId: number, bookId: number, searchJobId: string, index: number, user: RequestUser): Promise<IrcJobView> {
    const book = await this.book(libraryId, bookId, user);
    if (book.status !== 'missing') throw new ConflictException('This book already has a file. Unmatch it first to download another.');
    const tag = this.tag(libraryId, bookId);
    if (this.irc.tagOf(searchJobId, user.id) !== tag) throw new NotFoundException('This search is for another book');
    return this.irc.download(searchJobId, index, user.id, tag, async (filePath, fileName) => {
      await this.moduleRef.get(UploadService, { strict: false }).addFileToBook(bookId, fileName, createReadStream(filePath), user);
      await this.repo.recordDownload(bookId);
    });
  }
}
