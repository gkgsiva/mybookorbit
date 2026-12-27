import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import type { PermissionService } from '../../common/services/permission.service';
import type { RequestUser } from '../../common/types/request-user';
import type { BookService } from '../book/book.service';
import { BookSourcesAccess } from './book-sources-access.service';
import type { BookSourcesRepository } from './book-sources.repository';

describe('BookSourcesAccess', () => {
  const user = { id: 7 } as RequestUser;
  const repo = { findBook: vi.fn() };
  const books = { verifyBookAccess: vi.fn() };
  const permissions = { userHas: vi.fn() };
  const access = new BookSourcesAccess(
    repo as unknown as BookSourcesRepository,
    books as unknown as BookService,
    permissions as unknown as PermissionService,
  );

  beforeEach(() => vi.resetAllMocks());

  it('gives a book only to people who may see it', async () => {
    repo.findBook.mockResolvedValueOnce({ bookId: 1 }).mockResolvedValueOnce(null);
    expect(await access.book(1, user)).toEqual({ bookId: 1 });
    await expect(access.book(2, user)).rejects.toThrow(NotFoundException);

    books.verifyBookAccess.mockRejectedValue(new ForbiddenException());
    await expect(access.book(1, user)).rejects.toThrow(ForbiddenException);
    expect(repo.findBook).toHaveBeenCalledTimes(2);
  });

  it('asks for the upload permission before files are added', () => {
    permissions.userHas.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(() => access.assertMayAddFiles(user)).not.toThrow();
    expect(() => access.assertMayAddFiles(user)).toThrow(ForbiddenException);
    expect(permissions.userHas).toHaveBeenCalledWith(user, Permission.LibraryUpload);
  });
});
