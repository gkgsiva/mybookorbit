import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import { PermissionService } from '../../common/services/permission.service';
import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { BookSourcesRepository, type WantedBook } from './book-sources.repository';

@Injectable()
export class BookSourcesAccess {
  constructor(
    private readonly repo: BookSourcesRepository,
    private readonly books: BookService,
    private readonly permissions: PermissionService,
  ) {}

  async book(bookId: number, user: RequestUser): Promise<WantedBook> {
    await this.books.verifyBookAccess(bookId, user);
    const book = await this.repo.findBook(bookId);
    if (!book) throw new NotFoundException(`Book ${bookId} not found`);
    return book;
  }

  /** For work in the background, where access was checked when it was asked for. */
  find(bookId: number): Promise<WantedBook | null> {
    return this.repo.findBook(bookId);
  }

  /** The same permission as adding a file from the browser. */
  assertMayAddFiles(user: RequestUser): void {
    if (!this.permissions.userHas(user, Permission.LibraryUpload)) throw new ForbiddenException('You may not add files to books');
  }
}
