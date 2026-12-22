import { Injectable, BadRequestException, Inject } from '@nestjs/common';
import { count, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookFiles, books } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type BookFileAvailability = {
  hasAttachedFiles: boolean;
  hasValidPhysicalLocation: boolean;
  canRead: boolean;
  canDeliver: boolean;
  canModifyFileOperations: boolean;
  metadataAccessible: boolean;
};

export function hasValidPhysicalLocation<T extends { libraryFolderId: number | null; folderPath: string | null }>(
  book: T,
): book is T & { libraryFolderId: number; folderPath: string } {
  return book.libraryFolderId != null && typeof book.folderPath === 'string' && book.folderPath.trim().length > 0;
}

@Injectable()
export class BookFileAvailabilityService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async inspect(bookId: number): Promise<BookFileAvailability | null> {
    const [book] = await this.db
      .select({
        libraryFolderId: books.libraryFolderId,
        folderPath: books.folderPath,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .limit(1);
    if (!book) return null;

    const [fileCount] = await this.db.select({ value: count() }).from(bookFiles).where(eq(bookFiles.bookId, bookId));
    const hasAttachedFiles = Number(fileCount?.value ?? 0) > 0;
    const hasLocation = hasValidPhysicalLocation(book);

    return {
      hasAttachedFiles,
      hasValidPhysicalLocation: hasLocation,
      canRead: hasAttachedFiles,
      canDeliver: hasAttachedFiles && hasLocation,
      canModifyFileOperations: hasAttachedFiles && hasLocation,
      metadataAccessible: true,
    };
  }

  async assertDeliverable(bookId: number): Promise<void> {
    const availability = await this.inspect(bookId);
    if (!availability) throw new BadRequestException('Book not found');
    if (!availability.canDeliver) throw new BadRequestException('No file is attached to this book');
  }

  async assertFileModifiable(bookId: number): Promise<void> {
    const availability = await this.inspect(bookId);
    if (!availability) throw new BadRequestException('Book not found');
    if (!availability.canModifyFileOperations) throw new BadRequestException('File operations are unavailable for this metadata-only book');
  }

  inspectFields(book: { libraryFolderId: number | null; folderPath: string | null }, attachedFileCount: number): BookFileAvailability {
    const hasAttachedFiles = attachedFileCount > 0;
    const hasLocation = hasValidPhysicalLocation(book);
    return {
      hasAttachedFiles,
      hasValidPhysicalLocation: hasLocation,
      canRead: hasAttachedFiles,
      canDeliver: hasAttachedFiles && hasLocation,
      canModifyFileOperations: hasAttachedFiles && hasLocation,
      metadataAccessible: true,
    };
  }
}
