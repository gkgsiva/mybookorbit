import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';

import type { PermissionService } from '../../common/services/permission.service';
import type { RequestUser } from '../../common/types/request-user';
import type { BucketFilesService } from '../cloud-storage/bucket-files.service';
import { AutoMatchController } from './auto-match.controller';
import type { AutoMatchRepository } from './auto-match.repository';
import { AutoMatchService } from './auto-match.service';
import type { BookSourcesAccess } from './book-sources-access.service';
import type { BookSourcesRepository } from './book-sources.repository';
import type { BucketCopyQueue, CopyTask } from './bucket-copy-queue.service';
import { BucketMatchService, type ClearClaim } from './bucket-match.service';

const NOW = new Date('2026-12-29T12:00:00Z');
const YESTERDAY = new Date('2026-12-28T12:00:00Z');

describe('AutoMatchService', () => {
  const user = { id: 7, active: true } as RequestUser;
  const claim = (bookId: number, title: string, key: string): ClearClaim => ({
    book: { bookId, libraryId: 1, title, authors: ['Frank Herbert'], seriesName: null, seriesIndex: null },
    file: { key, size: 5 },
  });
  const dune = claim(1, 'Dune', 'in/Frank Herbert - Dune.pdf');
  const library = { libraryId: 1, userId: 7, checkedAt: YESTERDAY, error: null, createdAt: YESTERDAY };

  const repo = {
    libraries: vi.fn(),
    library: vi.fn(),
    turnOn: vi.fn(),
    turnOff: vi.fn(),
    finishCheck: vi.fn(),
    unavailableKeys: vi.fn(),
    givenUp: vi.fn(),
    beginAttempt: vi.fn(),
    endAttempt: vi.fn(),
    recent: vi.fn(),
  };
  const books = { hasFile: vi.fn() };
  const matches = { scope: vi.fn(), clearClaims: vi.fn(), sureClaims: vi.fn() };
  const queue = { add: vi.fn(), idle: vi.fn() };
  const bucket = { enabled: vi.fn(), readRange: vi.fn() };
  const access = { assertMayAddFiles: vi.fn() };
  const permissions = { userHas: vi.fn() };
  const users = { findByIdWithPermissions: vi.fn() };
  let service: AutoMatchService;

  const queued = () => (queue.add.mock.calls[0]?.[1] ?? []) as CopyTask[];

  beforeEach(() => {
    vi.resetAllMocks();
    repo.libraries.mockResolvedValue([library]);
    repo.library.mockResolvedValue(library);
    repo.unavailableKeys.mockResolvedValue(new Set());
    repo.givenUp.mockResolvedValue(new Set());
    repo.recent.mockResolvedValue([]);
    matches.scope.mockResolvedValue({ libraryId: 1 });
    matches.clearClaims.mockResolvedValue([dune]);
    const checker = new BucketMatchService(
      null as never,
      bucket as unknown as BucketFilesService,
      null as never,
      null as never,
      null as never,
      null as never,
    );
    matches.sureClaims.mockImplementation((claims: ClearClaim[]) => checker.sureClaims(claims));
    queue.add.mockImplementation((_id: number, tasks: unknown[]) => tasks.length);
    bucket.enabled.mockReturnValue(true);
    permissions.userHas.mockReturnValue(true);
    users.findByIdWithPermissions.mockResolvedValue(user);
    service = new AutoMatchService(
      repo as unknown as AutoMatchRepository,
      books as unknown as BookSourcesRepository,
      matches as unknown as BucketMatchService,
      queue as unknown as BucketCopyQueue,
      bucket as unknown as BucketFilesService,
      access as unknown as BookSourcesAccess,
      permissions as unknown as PermissionService,
      { get: () => users } as unknown as ModuleRef,
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
    vi.useRealTimers();
  });

  it('checks a library once a night, and counts the check only when the files are in', async () => {
    let done!: () => void;
    queue.idle.mockReturnValue(new Promise<void>((resolve) => (done = resolve)));
    const run = service.runDue(NOW);
    await vi.waitFor(() => expect(queue.idle).toHaveBeenCalled());
    expect(queue.add).toHaveBeenCalledWith(1, [expect.objectContaining({ bookId: 1, key: dune.file.key })], user);
    expect(repo.finishCheck).not.toHaveBeenCalled();
    done();
    await run;
    expect(repo.finishCheck).toHaveBeenCalledWith(1, null);

    queue.add.mockClear();
    repo.libraries.mockResolvedValue([
      { ...library, checkedAt: NOW },
      { ...library, checkedAt: null, createdAt: NOW },
    ]);
    await service.runDue(NOW);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('leaves out files that are taken, given up, an audiobook or not surely the book', async () => {
    matches.clearClaims.mockResolvedValue([
      dune,
      claim(2, 'Emperor', 'in/Frank Herbert - Emperor.pdf'),
      claim(3, 'Heretics', 'in/Frank Herbert - Heretics.m4b'),
      claim(4, 'Dune', 'in/Frank Herbert - Dune Messiah.pdf'),
      claim(5, 'Dune Messiah', 'in/Frank Herbert - Dune Messiah.pdf'),
    ]);
    repo.unavailableKeys.mockResolvedValue(new Set([dune.file.key]));
    repo.givenUp.mockResolvedValue(new Set(['2 in/Frank Herbert - Emperor.pdf']));
    await service.runDue(NOW);
    expect(queued().map((task) => task.bookId)).toEqual([5]);
  });

  it('gives no file to two books', async () => {
    matches.clearClaims.mockResolvedValue([dune, { ...dune, book: { ...dune.book, bookId: 9 } }]);
    await service.runDue(NOW);
    expect(queued()).toEqual([]);
    expect(repo.finishCheck).toHaveBeenCalledWith(1, null);
  });

  it('leaves a file it cannot read for the next night', async () => {
    matches.clearClaims.mockResolvedValue([claim(1, 'Dune', 'in/Frank Herbert - Dune.epub')]);
    bucket.readRange.mockRejectedValue(new Error('timeout'));
    await service.runDue(NOW);
    expect(queued()).toEqual([]);
    expect(repo.finishCheck).toHaveBeenCalledWith(1, null);
  });

  it('looks again before each copy, and keeps the outcome', async () => {
    await service.runDue(NOW);
    const [task] = queued();
    books.hasFile.mockResolvedValueOnce(true).mockResolvedValue(false);
    expect(await task.before!()).toBe(false);
    repo.library.mockResolvedValueOnce(null);
    expect(await task.before!()).toBe(false);
    expect(repo.beginAttempt).not.toHaveBeenCalled();
    expect(await task.before!()).toBe(true);
    expect(repo.beginAttempt).toHaveBeenCalledWith(1, dune.file.key, 1);
    await task.after!('broken');
    expect(repo.endAttempt).toHaveBeenCalledWith(dune.file.key, 1, 'broken');
  });

  it('says why when the person who turned it on is gone or the bucket fails', async () => {
    users.findByIdWithPermissions.mockResolvedValueOnce(null);
    await service.runDue(NOW);
    expect(repo.finishCheck).toHaveBeenCalledWith(1, 'The person who turned this on may no longer manage libraries');
    matches.clearClaims.mockRejectedValue(new Error('The bucket could not be listed'));
    await service.runDue(NOW);
    expect(repo.finishCheck).toHaveBeenLastCalledWith(1, 'The bucket could not be listed');
    repo.libraries.mockRejectedValue(new Error('database away'));
    await expect(service.runDue(NOW)).resolves.toBeUndefined();
  });

  it('looks soon after the start and then every ten minutes, only with a bucket', async () => {
    vi.useFakeTimers();
    repo.libraries.mockResolvedValue([]);
    bucket.enabled.mockReturnValue(false);
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(repo.libraries).not.toHaveBeenCalled();
    bucket.enabled.mockReturnValue(true);
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(repo.libraries).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(repo.libraries).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(repo.libraries).toHaveBeenCalledTimes(2);
  });

  it('is switched per library by people who may add files to it', async () => {
    const controller = new AutoMatchController(service);
    repo.recent.mockResolvedValue([{ bookId: 1, title: 'Dune', key: 'in/new/Dune.epub', at: NOW, error: null }]);
    expect(await controller.set(1, { enabled: true }, user)).toEqual({
      enabled: true,
      checkedAt: YESTERDAY.toISOString(),
      error: null,
      recent: [{ bookId: 1, title: 'Dune', fileName: 'Dune.epub', folder: 'in/new', at: NOW.toISOString(), error: null }],
    });
    expect(repo.turnOn).toHaveBeenCalledWith(1, 7);

    repo.library.mockResolvedValue(null);
    expect(await controller.set(1, { enabled: false }, user)).toMatchObject({ enabled: false, checkedAt: null });
    expect(repo.turnOff).toHaveBeenCalledWith(1);

    access.assertMayAddFiles.mockImplementation(() => {
      throw new ForbiddenException();
    });
    await expect(controller.set(1, { enabled: true }, user)).rejects.toThrow(ForbiddenException);
    matches.scope.mockRejectedValue(new NotFoundException());
    await expect(controller.state(1, user)).rejects.toThrow(NotFoundException);
    expect(repo.turnOn).toHaveBeenCalledOnce();
  });
});
