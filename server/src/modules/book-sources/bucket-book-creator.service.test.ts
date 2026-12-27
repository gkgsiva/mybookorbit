import { mkdtemp, rm, writeFile } from 'fs/promises';
import type { ModuleRef } from '@nestjs/core';
import { tmpdir } from 'os';
import { join } from 'path';
import { text } from 'stream/consumers';

import type { RequestUser } from '../../common/types/request-user';
import type { BucketFileRow } from '../../db/cloud-schema';
import { BookMetadataFetchOrchestratorService } from '../book-metadata-fetch/book-metadata-fetch-orchestrator.service';
import type { BookService } from '../book/book.service';
import type { MetadataOnlyBookService } from '../book/metadata-only-book.service';
import type { BucketFilesService } from '../cloud-storage/bucket-files.service';
import { UploadProcessorService } from '../upload/upload-processor.service';
import { UploadService } from '../upload/upload.service';
import type { BookSourcesAccess } from './book-sources-access.service';
import { BucketBookCreator } from './bucket-book-creator.service';
import type { BucketBookMatcher, LibraryMatch } from './bucket-book-matcher.service';
import type { BucketBooksRepository } from './bucket-books.repository';

const NEW: LibraryMatch = { state: 'new', matches: [] };
const known = (state: LibraryMatch['state'], bookId: number): LibraryMatch => ({
  state,
  matches: [{ bookId, title: 'Dune', authors: [], hasFiles: state === 'withFile' }],
});

describe('BucketBookCreator', () => {
  const user = { id: 7 } as RequestUser;
  const job = { libraryId: 1, user, options: { allFormats: false, findDetails: true } };
  let dir: string;
  let works: Record<string, string[]>;
  let matches: Record<string, LibraryMatch>;

  const repo = {
    filesOf: vi.fn(([workId]: string[]) => {
      const rows = (works[workId] ?? []).map((objectKey) => ({
        objectKey,
        workId,
        title: 'Dune',
        authors: ['Frank Herbert'],
        seriesName: 'Dune',
        seriesIndex: '1',
        isbn: null,
      }));
      return Promise.resolve(new Map(rows.length > 0 ? [[workId, rows as unknown as BucketFileRow[]]] : []));
    }),
    allowedFormats: vi.fn(),
    clearWorksAfter: vi.fn((_: number, after: string) =>
      Promise.resolve(
        Object.keys(works)
          .sort()
          .filter((id) => id > after)
          .slice(0, 2),
      ),
    ),
    recordUse: vi.fn(),
    setError: vi.fn(),
    bookWithFile: vi.fn(),
    bookDetails: vi.fn(),
  };
  const upload = { addFileToBook: vi.fn() };
  const processor = { extractMetadata: vi.fn() };
  const fetcher = { scheduleRequestedBooks: vi.fn(), scheduleImportedBooksIfEligible: vi.fn() };
  const books = { deleteBooks: vi.fn(), updateMetadata: vi.fn() };
  const newBooks = { create: vi.fn() };
  const access = { book: vi.fn() };
  let creator: BucketBookCreator;

  beforeEach(async () => {
    vi.clearAllMocks();
    dir = await mkdtemp(join(tmpdir(), 'creator-'));
    works = { a: ['in/Dune.epub', 'in/Dune.pdf'] };
    matches = {};
    let nextId = 100;
    repo.allowedFormats.mockResolvedValue([]);
    repo.setError.mockResolvedValue(undefined);
    repo.bookWithFile.mockResolvedValue(null);
    repo.bookDetails.mockResolvedValue({ title: 'DUNE', authors: ['Frank Herbert'], seriesName: null, seriesIndex: null });
    newBooks.create.mockImplementation(() => Promise.resolve({ bookId: nextId++, outcome: 'added' }));
    upload.addFileToBook.mockImplementation(async (_bookId: number, name: string, stream: NodeJS.ReadableStream) => {
      await text(stream);
      return { absolutePath: `/books/${name}` };
    });
    const services = new Map<unknown, unknown>([
      [UploadService, upload],
      [UploadProcessorService, processor],
      [BookMetadataFetchOrchestratorService, fetcher],
    ]);
    const bucket = {
      withLocalCopy: async (key: string, use: (path: string) => Promise<unknown>) => {
        const path = join(dir, 'file');
        await writeFile(path, `bytes of ${key}`);
        return use(path);
      },
    };
    const matcher = { match: (_: number, [file]: BucketFileRow[]) => Promise.resolve([matches[file.workId] ?? NEW]) };
    creator = new BucketBookCreator(
      bucket as unknown as BucketFilesService,
      repo as unknown as BucketBooksRepository,
      matcher as unknown as BucketBookMatcher,
      access as unknown as BookSourcesAccess,
      books as unknown as BookService,
      newBooks as unknown as MetadataOnlyBookService,
      { get: (type: unknown) => services.get(type) } as unknown as ModuleRef,
    );
  });

  afterEach(() => rm(dir, { recursive: true, force: true }));

  const finished = () => vi.waitFor(() => expect(creator.status(1).running).toBe(false));

  it('makes a book, keeps the approved details and looks up the rest', async () => {
    expect(creator.add([{ workId: 'a' }, { workId: 'a' }], job)).toMatchObject({ running: true, total: 1 });
    await finished();

    expect(creator.status(1)).toMatchObject({ processed: 1, created: 1, failed: 0 });
    expect(upload.addFileToBook.mock.calls.map(([bookId, name]) => [bookId, name])).toEqual([[100, 'Dune.epub']]);
    expect(repo.recordUse).toHaveBeenCalledWith('in/Dune.epub', 100);
    expect(processor.extractMetadata).toHaveBeenCalledWith(100, '/books/Dune.epub', 'epub');
    expect(books.updateMetadata).toHaveBeenCalledWith(100, { title: 'Dune', seriesName: 'Dune', seriesIndex: '1' }, user);
    expect(fetcher.scheduleRequestedBooks).toHaveBeenCalledWith(1, [100]);
  });

  it('adds the other formats only when asked, and goes on when one of them fails', async () => {
    works.a.push('in/Dune.mobi');
    upload.addFileToBook.mockImplementation((_bookId: number, name: string, stream: NodeJS.ReadableStream) =>
      text(stream).then(() => (name.endsWith('.pdf') ? Promise.reject(new Error('disk full')) : { absolutePath: name })),
    );
    creator.add([{ workId: 'a' }], { ...job, options: { allFormats: true, findDetails: false } });
    await finished();

    expect(creator.status(1)).toMatchObject({ created: 1, failed: 0 });
    expect(repo.recordUse.mock.calls).toEqual([
      ['in/Dune.epub', 100],
      ['in/Dune.mobi', 100],
    ]);
    expect(fetcher.scheduleRequestedBooks).not.toHaveBeenCalled();
    expect(fetcher.scheduleImportedBooksIfEligible).toHaveBeenCalledWith(1, [100]);
  });

  it('works through every clear book and treats those the library may have by how sure the match is', async () => {
    works = { a: ['a.epub'], b: ['b.epub'], c: ['c.epub'], d: ['d.epub'], e: ['e.epub'] };
    matches = { b: known('withoutFile', 5), c: known('withFile', 6), d: known('similar', 7) };
    repo.bookWithFile.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(9);
    creator.addEveryClear(5, job);
    await finished();

    expect(creator.status(1)).toMatchObject({ total: 5, processed: 5, created: 1, attached: 1, present: 2, unsure: 1, failed: 0 });
    expect(repo.recordUse.mock.calls).toEqual([
      ['a.epub', 100],
      ['b.epub', 5],
      ['c.epub', 6],
      ['e.epub', 9],
    ]);
  });

  it('follows what the person chose instead of the match', async () => {
    works = { a: ['a.epub'], b: ['b.epub'], c: ['c.epub'] };
    matches = { a: known('similar', 5), b: known('similar', 5) };
    access.book.mockImplementation((bookId: number) => Promise.resolve({ libraryId: bookId === 5 ? 1 : 2 }));
    creator.add(
      [
        { workId: 'a', bookId: 5 },
        { workId: 'b', separate: true },
        { workId: 'c', bookId: 6 },
      ],
      job,
    );
    await finished();

    expect(creator.status(1)).toMatchObject({ attached: 1, created: 1, failed: 1 });
    expect(repo.setError).toHaveBeenCalledWith('c', 'The chosen book is in another library');
  });

  it('leaves no empty book behind when its file cannot be added', async () => {
    upload.addFileToBook.mockRejectedValue(new Error('disk full'));
    creator.add([{ workId: 'a' }], job);
    await finished();

    expect(books.deleteBooks).toHaveBeenCalledWith([100], user);
    expect(repo.setError).toHaveBeenCalledWith('a', 'disk full');
    expect(creator.status(1)).toMatchObject({ created: 0, failed: 1, processed: 1 });
  });

  it('says why a file cannot become a book', async () => {
    repo.allowedFormats.mockResolvedValue(['cbz']);
    creator.add([{ workId: 'a' }, { workId: 'gone' }], job);
    await finished();

    expect(repo.setError.mock.calls).toEqual([
      ['a', 'The library does not accept this format'],
      ['gone', 'The file is no longer in the bucket'],
    ]);
    expect(newBooks.create).not.toHaveBeenCalled();
  });

  it('keeps a book whose details could not be read', async () => {
    processor.extractMetadata.mockRejectedValueOnce(new Error('damaged file'));
    creator.add([{ workId: 'a' }], job);
    await finished();

    expect(creator.status(1)).toMatchObject({ created: 1, failed: 0 });
    expect(books.deleteBooks).not.toHaveBeenCalled();
  });

  it('stops after the book it is working on, and starts afresh when asked again', async () => {
    works = { a: ['a.epub'], b: ['b.epub'], c: ['c.epub'] };
    creator.addEveryClear(3, job);
    creator.stop(1);
    await finished();
    expect(creator.status(1).processed).toBe(0);

    creator.addEveryClear(3, job);
    await finished();
    expect(creator.status(1)).toMatchObject({ total: 3, created: 3 });
  });

  it('ends the run when the database fails', async () => {
    repo.clearWorksAfter.mockRejectedValueOnce(new Error('connection lost'));
    creator.addEveryClear(1, job);
    await finished();
    expect(creator.status(1)).toMatchObject({ running: false, processed: 0 });
  });

  it('has nothing to do for an empty list', () => {
    expect(creator.addEveryClear(0, job)).toMatchObject({ running: false, total: 0 });
    expect(creator.status(2)).toMatchObject({ running: false, total: 0 });
  });
});
