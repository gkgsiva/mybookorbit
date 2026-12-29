import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';

import type { MamDownloadAnswer } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { MamDownloadRow } from '../../db/cloud-schema';
import type { HelperMailbox } from '../cloud-storage/helper-mailbox.service';
import type { BookSourcesAccess } from './book-sources-access.service';
import type { MamDownloadNotifier } from './mam-download-notifier.service';
import { MamDownloadsService } from './mam-downloads.service';
import type { MamDownloadsRepository } from './mam-downloads.repository';
import type { MamSearchService } from './mam-search.service';
import type { MamSwitch } from './mam-switch.service';

const user = { id: 7, active: true } as RequestUser;
const row = (more: Partial<MamDownloadRow> = {}): MamDownloadRow => ({
  id: 'd1',
  bookId: 1,
  userId: 7,
  torrentId: 5,
  title: 'Dune',
  error: null,
  askedAt: null,
  createdAt: new Date(),
  ...more,
});
const answer = (more: Partial<MamDownloadAnswer>): MamDownloadAnswer => ({
  state: 'downloading',
  percent: 40,
  seeders: 3,
  files: [],
  fileName: null,
  error: null,
  ...more,
});

describe('MamDownloadsService', () => {
  const mailbox = { send: vi.fn(), answer: vi.fn(), clear: vi.fn(), withFile: vi.fn() };
  const mamSwitch = { available: vi.fn(), enabled: vi.fn() };
  const repo = { start: vi.fn(), ofBook: vi.fn(), underWay: vi.fn(), fail: vi.fn(), remove: vi.fn(), markAsked: vi.fn() };
  const notifier = { ready: vi.fn(), needsChoice: vi.fn(), failed: vi.fn() };
  const searches = { torrent: vi.fn() };
  const access = { book: vi.fn(), find: vi.fn(), assertMayAddFiles: vi.fn() };
  const upload = { addFileToBook: vi.fn(), findByIdWithPermissions: vi.fn() };
  let service: MamDownloadsService;

  beforeEach(() => {
    vi.resetAllMocks();
    mamSwitch.available.mockReturnValue(true);
    mamSwitch.enabled.mockResolvedValue(true);
    mailbox.withFile.mockImplementation((_id: string, use: (path: string) => Promise<unknown>) => use('/dev/null'));
    repo.fail.mockResolvedValue(true);
    repo.markAsked.mockResolvedValue(true);
    repo.underWay.mockResolvedValue([]);
    access.find.mockResolvedValue({ title: 'Dune', authors: ['Frank Herbert'] });
    upload.findByIdWithPermissions.mockResolvedValue(user);
    searches.torrent.mockReturnValue({ title: 'Dune', freeleech: false });
    service = new MamDownloadsService(
      mamSwitch as unknown as MamSwitch,
      mailbox as unknown as HelperMailbox,
      repo as unknown as MamDownloadsRepository,
      searches as unknown as MamSearchService,
      access as unknown as BookSourcesAccess,
      { get: () => upload } as unknown as ModuleRef,
      notifier as unknown as MamDownloadNotifier,
    );
  });

  it.each([
    [true, false, true],
    [true, true, false],
    [false, false, false],
  ])('spends a wedge only when asked and useful (asked %s, freeleech %s)', async (useWedge, freeleech, wedge) => {
    searches.torrent.mockReturnValue({ title: 'Dune', freeleech });
    repo.start.mockImplementation((started: MamDownloadRow) => Promise.resolve(row(started)));
    expect(await service.start(1, 's1', 5, useWedge, user)).toMatchObject({ state: 'waiting', title: 'Dune' });
    expect(mailbox.send).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: 'download', torrentId: 5, file: null, wedge }));
  });

  it('starts one download per book, and none that the helper cannot see', async () => {
    repo.start.mockResolvedValueOnce(null);
    await expect(service.start(1, 's1', 5, false, user)).rejects.toThrow(ConflictException);
    repo.start.mockResolvedValueOnce(row());
    mailbox.send.mockRejectedValueOnce(new Error('S3 is away'));
    await expect(service.start(1, 's1', 5, false, user)).rejects.toThrow('S3 is away');
    expect(repo.remove).toHaveBeenCalled();
  });

  it('shows what the helper last wrote', async () => {
    repo.ofBook.mockResolvedValueOnce(null);
    expect(await service.status(1, user)).toBeNull();
    repo.ofBook.mockResolvedValue(row());
    mailbox.answer.mockResolvedValueOnce(answer({ error: 'fetch failed' }));
    expect(await service.status(1, user)).toMatchObject({ state: 'downloading', percent: 40, seeders: 3, error: 'fetch failed' });
    repo.ofBook.mockResolvedValue(row({ createdAt: new Date(Date.now() - 60_000) }));
    mailbox.answer.mockResolvedValueOnce(null);
    expect(await service.status(1, user)).toMatchObject({ state: 'waiting', helperQuiet: true });
  });

  it('keeps the reason of a failure and clears the bucket', async () => {
    repo.ofBook.mockResolvedValue(row());
    mailbox.answer.mockResolvedValue(answer({ state: 'error', error: 'no ebook' }));
    mailbox.clear.mockRejectedValue(new Error('later'));
    expect(await service.status(1, user)).toMatchObject({ state: 'error', error: 'no ebook' });
    expect(repo.fail).toHaveBeenCalledWith('d1', 'no ebook');
  });

  it('picks the file named like the book, and leaves an unclear one to the user', async () => {
    const files = ['Frank Herbert - Dune.epub', 'Frank Herbert - Children of Dune.epub'].map((path) => ({ path, sizeBytes: 1 }));
    repo.ofBook.mockResolvedValue(row());
    access.find.mockResolvedValue({ title: 'Children of Dune', authors: ['Frank Herbert'] });
    mailbox.answer.mockResolvedValue(answer({ state: 'choose', files }));
    await service.status(1, user);
    expect(mailbox.send).toHaveBeenCalledWith('d1', { kind: 'download', id: 'd1', torrentId: 5, file: files[1].path, wedge: false });

    mailbox.send.mockClear();
    access.find.mockResolvedValue({ title: 'Emma', authors: ['Jane Austen'] });
    expect(await service.status(1, user)).toMatchObject({ state: 'choose', files });
    expect(mailbox.send).not.toHaveBeenCalled();
    await service.chooseFile(1, files[0].path, user);
    expect(mailbox.send).toHaveBeenCalledWith('d1', expect.objectContaining({ file: files[0].path }));
    await expect(service.chooseFile(1, 'other.epub', user)).rejects.toThrow(NotFoundException);
  });

  it('adds a finished file once, in the name of who asked', async () => {
    let finish!: () => void;
    upload.addFileToBook.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    repo.ofBook.mockResolvedValue(row());
    mailbox.answer.mockResolvedValue(answer({ state: 'copied', fileName: 'Dune.epub' }));
    expect(await service.status(1, user)).toMatchObject({ state: 'adding' });
    expect(await service.status(1, user)).toMatchObject({ state: 'adding' });
    await expect(service.stop(1, user)).rejects.toThrow(ConflictException);
    await vi.waitFor(() => expect(upload.addFileToBook).toHaveBeenCalledTimes(1));
    expect(upload.addFileToBook).toHaveBeenCalledWith(1, 'Dune.epub', expect.anything(), user);
    finish();
    await vi.waitFor(() => expect(mailbox.clear).toHaveBeenCalledWith('d1'));
    expect(repo.remove).toHaveBeenCalledWith('d1');
  });

  it('brings files in without anyone looking, and says why one was refused', async () => {
    repo.underWay.mockResolvedValue([row(), row({ id: 'd2', bookId: 2 })]);
    mailbox.answer.mockResolvedValue(answer({ state: 'copied', fileName: 'Dune.epub' }));
    upload.addFileToBook.mockRejectedValueOnce(new Error('already attached'));
    await service.pass();
    expect(repo.fail).toHaveBeenCalledWith('d1', 'already attached');
    expect(repo.remove).toHaveBeenCalledWith('d2');

    upload.findByIdWithPermissions.mockResolvedValue({ ...user, active: false });
    await service.pass();
    expect(repo.fail).toHaveBeenCalledWith('d2', 'The account that asked for this file is gone');
    repo.underWay.mockRejectedValue(new Error('database away'));
    await expect(service.pass()).resolves.toBeUndefined();
  });

  it('stops waiting, and looks after downloads only when it is set up', async () => {
    repo.ofBook.mockResolvedValue(row());
    await service.stop(1, user);
    expect(mailbox.clear).toHaveBeenCalledWith('d1');
    expect(repo.remove).toHaveBeenCalledWith('d1');
    repo.ofBook.mockResolvedValue(null);
    await service.stop(1, user);
  });

  it('looks for finished downloads only while it is turned on, without a restart in between', async () => {
    vi.useFakeTimers();
    try {
      mamSwitch.available.mockReturnValue(false);
      service.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(mamSwitch.enabled).not.toHaveBeenCalled();

      mamSwitch.available.mockReturnValue(true);
      mamSwitch.enabled.mockResolvedValue(false);
      service.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(repo.underWay).not.toHaveBeenCalled();
      mamSwitch.enabled.mockResolvedValue(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(repo.underWay).toHaveBeenCalledTimes(1);
      service.onModuleDestroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells the user once how a download ended', async () => {
    repo.ofBook.mockResolvedValue(row());
    mailbox.answer.mockResolvedValue(answer({ state: 'error', error: 'no ebook' }));
    await service.status(1, user);
    expect(notifier.failed).toHaveBeenCalledWith(expect.objectContaining({ bookId: 1, userId: 7 }), 'no ebook');
    repo.fail.mockResolvedValue(false);
    await service.status(1, user);
    expect(notifier.failed).toHaveBeenCalledTimes(1);

    repo.underWay.mockResolvedValue([row()]);
    mailbox.answer.mockResolvedValue(answer({ state: 'copied', fileName: 'Dune.epub' }));
    await service.pass();
    expect(notifier.ready).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ bookId: 1, userId: 7 }));
  });

  it('asks the user once to choose a file, and not when the choice is clear', async () => {
    const files = ['One.epub', 'Two.epub'].map((path) => ({ path, sizeBytes: 1 }));
    mailbox.answer.mockResolvedValue(answer({ state: 'choose', files }));
    repo.underWay.mockResolvedValue([row()]);
    await service.pass();
    expect(notifier.needsChoice).toHaveBeenCalledTimes(1);
    repo.underWay.mockResolvedValue([row({ askedAt: new Date() })]);
    await service.pass();
    repo.underWay.mockResolvedValue([row()]);
    repo.markAsked.mockResolvedValue(false);
    await service.pass();
    repo.markAsked.mockResolvedValue(true);
    mailbox.answer.mockResolvedValue(answer({ state: 'choose', files: [{ path: 'Frank Herbert - Dune.epub', sizeBytes: 1 }, files[0]] }));
    await service.pass();
    expect(notifier.needsChoice).toHaveBeenCalledTimes(1);
  });
});
