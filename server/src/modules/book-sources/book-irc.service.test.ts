import { mkdtemp, rm, writeFile } from 'fs/promises';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Readable } from 'stream';
import { text } from 'stream/consumers';

import type { RequestUser } from '../../common/types/request-user';
import type { IrcDownloadService } from '../irc-download/irc-download.service';
import type { IrcResult } from '../irc-download/irc-results';
import type { BookSourcesAccess } from './book-sources-access.service';
import { BookIrcService, ircMatchOf, ircQueryFor } from './book-irc.service';

const dune = { title: 'Dune', authors: ['Frank Herbert'] };

describe('ircQueryFor', () => {
  it.each([
    [dune, 'Frank Herbert Dune'],
    [{ title: 'Emma (Annotated)', authors: [] }, 'Emma'],
    [{ title: 'Sapiens: A Brief History of Humankind', authors: ['Yuval Noah Harari'] }, 'Yuval Noah Harari Sapiens'],
    [{ title: 'Dune: Part One', authors: [] }, 'Dune Part One'],
  ])('makes a query of %j', (book, query) => {
    expect(ircQueryFor(book)).toBe(query);
  });
});

describe('ircMatchOf', () => {
  it('scores the book itself and passes over others', () => {
    const matchOf = ircMatchOf(dune);
    expect(matchOf({ title: 'Frank Herbert - Dune' } as IrcResult)).toBeGreaterThan(5);
    expect(matchOf({ title: 'Jane Austen - Emma' } as IrcResult)).toBeNull();
  });
});

describe('BookIrcService', () => {
  const user = { id: 7 } as RequestUser;
  const access = { book: vi.fn(), assertMayAddFiles: vi.fn() };
  const irc = { search: vi.fn(), get: vi.fn(), download: vi.fn(), tagOf: vi.fn() };
  const addFileToBook = vi.fn();
  let service: BookIrcService;

  beforeEach(() => {
    vi.resetAllMocks();
    access.book.mockResolvedValue(dune);
    irc.tagOf.mockReturnValue('book:1');
    service = new BookIrcService(
      access as unknown as BookSourcesAccess,
      irc as unknown as IrcDownloadService,
      { get: () => ({ addFileToBook }) } as unknown as ModuleRef,
    );
  });

  it('searches for what was typed, or else for the book', async () => {
    await service.search(1, ' dune epub ', user);
    await service.search(1, undefined, user);
    expect(irc.search.mock.calls.map(([query, userId, tag]) => [query, userId, tag])).toEqual([
      ['dune epub', 7, 'book:1'],
      ['Frank Herbert Dune', 7, 'book:1'],
    ]);
    access.book.mockResolvedValue({ title: '', authors: [] });
    await expect(service.search(1, '', user)).rejects.toThrow(BadRequestException);
  });

  it('keeps the jobs of one book away from another', async () => {
    await service.job(1, 'j', user);
    expect(irc.get).toHaveBeenCalledWith('j', 7);
    await expect(service.job(2, 'j', user)).rejects.toThrow(NotFoundException);
    await expect(service.download(2, 'j', 0, user)).rejects.toThrow(NotFoundException);
    expect(irc.download).not.toHaveBeenCalled();
  });

  it('adds the downloaded file to the book', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'irc-'));
    try {
      const path = join(dir, 'x');
      await writeFile(path, 'bytes');
      let received = '';
      addFileToBook.mockImplementation(async (_bookId: number, _name: string, stream: Readable) => {
        received = await text(stream);
      });
      await service.download(1, 'j', 3, user);
      const [jobId, index, userId, tag, store] = irc.download.mock.calls[0];
      expect([jobId, index, userId, tag]).toEqual(['j', 3, 7, 'book:1']);
      await store(path, 'Dune.epub');
      expect(addFileToBook).toHaveBeenCalledWith(1, 'Dune.epub', expect.anything(), user);
      expect(received).toBe('bytes');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
