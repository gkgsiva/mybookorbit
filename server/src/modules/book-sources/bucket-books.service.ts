import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

import type { BucketBookPage, BucketBooksStatus, BucketCreateOptions, BucketCreateStatus, BucketScanStatus } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BucketFilesService } from '../cloud-storage/bucket-files.service';
import { LibraryService } from '../library/library.service';
import { BookSourcesAccess } from './book-sources-access.service';
import { BucketBookCreator } from './bucket-book-creator.service';
import { BucketBookMatcher } from './bucket-book-matcher.service';
import { BucketBooksRepository } from './bucket-books.repository';
import { describeBucketFile } from './bucket-match.service';
import { bookDetails, BucketScanService } from './bucket-scan.service';
import type { BucketBooksDto, CreateBucketBooksDto, EditBucketBookDto } from './dto/bucket-books.dto';

/** Suggests a book for every book file in the bucket that is not in a library yet, and makes the approved ones. */
@Injectable()
export class BucketBooksService {
  constructor(
    private readonly repo: BucketBooksRepository,
    private readonly bucket: BucketFilesService,
    private readonly scanner: BucketScanService,
    private readonly matcher: BucketBookMatcher,
    private readonly creator: BucketBookCreator,
    private readonly access: BookSourcesAccess,
    private readonly libraries: LibraryService,
  ) {}

  private async assertMayCreate(libraryId: number, user: RequestUser): Promise<void> {
    await this.libraries.verifyAccessLevel(user, libraryId, 'editor');
    this.access.assertMayAddFiles(user);
  }

  scan(): BucketScanStatus {
    if (!this.bucket.enabled()) throw new ServiceUnavailableException('Cloud storage is not enabled on this server');
    return this.scanner.start();
  }

  async status(libraryId: number, user: RequestUser): Promise<BucketBooksStatus> {
    await this.libraries.verifyAccess(user, libraryId);
    return { scan: this.scanner.status(), create: this.creator.status(libraryId) };
  }

  async page(libraryId: number, { page, size, q, show }: BucketBooksDto, user: RequestUser): Promise<BucketBookPage> {
    await this.libraries.verifyAccess(user, libraryId);
    const [{ workIds, total }, counts] = await Promise.all([this.repo.page({ libraryId, show, q }, page, size), this.repo.counts(libraryId)]);
    const files = await this.repo.filesOf(workIds);
    const leads = workIds.flatMap((workId) => files.get(workId)?.slice(0, 1) ?? []);
    const matches = await this.matcher.match(libraryId, leads, user);
    return {
      page,
      size,
      total,
      counts,
      items: leads.map((lead, i) => {
        const own = files.get(lead.workId)!;
        return {
          workId: lead.workId,
          title: lead.title,
          authors: lead.authors,
          seriesName: lead.seriesName,
          seriesIndex: lead.seriesIndex,
          clear: lead.clear,
          pending: own.some((file) => file.pending),
          hidden: own.every((file) => file.hidden),
          error: lead.error,
          files: own.map((file) => describeBucketFile({ key: file.objectKey, size: file.sizeBytes })),
          ...matches[i],
        };
      }),
    };
  }

  async create(libraryId: number, { items, ...options }: CreateBucketBooksDto, user: RequestUser): Promise<BucketCreateStatus> {
    await this.assertMayCreate(libraryId, user);
    return this.creator.add(items, { libraryId, user, options });
  }

  async createClear(libraryId: number, options: BucketCreateOptions, user: RequestUser): Promise<BucketCreateStatus> {
    await this.assertMayCreate(libraryId, user);
    return this.creator.addEveryClear((await this.repo.counts(libraryId)).clear, { libraryId, user, options });
  }

  async stop(libraryId: number, user: RequestUser): Promise<BucketCreateStatus> {
    await this.assertMayCreate(libraryId, user);
    this.creator.stop(libraryId);
    return this.creator.status(libraryId);
  }

  /** Returns the new id, which other files of the same book may share already. */
  async edit(workId: string, dto: EditBucketBookDto): Promise<{ workId: string }> {
    const details = bookDetails(dto);
    if (!(await this.repo.edit(workId, details))) throw new NotFoundException('This file is no longer in the list');
    return { workId: details.workId };
  }

  hide(workIds: string[], hidden: boolean): Promise<void> {
    return this.repo.setHidden(workIds, hidden);
  }
}
