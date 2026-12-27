import { Injectable } from '@nestjs/common';

import type { BucketBookMatch, BucketBookState } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { BucketFileRow } from '../../db/cloud-schema';
import type { CreateMetadataOnlyBookDto } from '../book/dto/create-metadata-only-book.dto';
import { MetadataOnlyBookService, requesterContentFilters } from '../book/metadata-only-book.service';
import type { IdentityResult } from '../book/metadata-only-identity';
import { mayBeSameTitle } from './bucket-name-guess';

const MAX_MATCHES = 5;

export interface LibraryMatch {
  state: BucketBookState;
  matches: BucketBookMatch[];
}

export function newBookFrom(libraryId: number, file: BucketFileRow): CreateMetadataOnlyBookDto {
  return {
    libraryId,
    title: file.title,
    authors: file.authors,
    series: file.seriesName ? { name: file.seriesName, position: file.seriesIndex ?? undefined } : undefined,
    isbns: file.isbn ? [file.isbn] : undefined,
  };
}

/** Narrows the library's own, wider search for similar titles to books that may really be this one. */
export function libraryMatch(title: string, authors: string[], { matches, overflow }: IdentityResult): LibraryMatch {
  const view = (list: IdentityResult['matches']) =>
    list.slice(0, MAX_MATCHES).map((match) => ({ bookId: match.bookId, title: match.title, authors: match.authors, hasFiles: match.hasFiles }));
  const same = matches.filter(({ confirmed, reasons }) => confirmed || (reasons.includes('title') && reasons.includes('author')));
  if (same.length === 1) return { state: same[0].hasFiles ? 'withFile' : 'withoutFile', matches: view(same) };
  const similar = matches.filter((match) => {
    const authorDiffers = authors.length > 0 && match.authors.length > 0 && !match.reasons.includes('author');
    return match.reasons.includes('isbn') || (!authorDiffers && mayBeSameTitle(title, match.title));
  });
  if (similar.length > 0) return { state: 'similar', matches: view(similar) };
  return { state: overflow ? 'similar' : 'new', matches: overflow ? view(matches) : [] };
}

@Injectable()
export class BucketBookMatcher {
  constructor(private readonly books: MetadataOnlyBookService) {}

  /** For each book, given by its best file, whether the library has it. */
  async match(libraryId: number, files: BucketFileRow[], user: RequestUser): Promise<LibraryMatch[]> {
    const found = await this.books.findIdentityMatches(
      files.map((file) => newBookFrom(libraryId, file)),
      { contentFilters: requesterContentFilters(user) },
    );
    return files.map((file, i) => libraryMatch(file.title, file.authors, found[i]));
  }
}
