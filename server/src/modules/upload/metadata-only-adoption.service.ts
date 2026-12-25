import { ConflictException, Injectable } from '@nestjs/common';
import { MetadataProviderKey, type UploadAdoptionPreview } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { MetadataOnlyBookService } from '../book/metadata-only-book.service';
import { LibraryService } from '../library/library.service';
import { MetadataExtractionService } from '../metadata/metadata-extraction.service';

@Injectable()
export class MetadataOnlyAdoptionService {
  constructor(
    private readonly extraction: MetadataExtractionService,
    private readonly libraryService: LibraryService,
    private readonly metadataOnlyBooks: MetadataOnlyBookService,
  ) {}

  async findCandidates(libraryId: number, absolutePath: string, format: string, user: RequestUser): Promise<UploadAdoptionPreview> {
    await this.libraryService.verifyAccess(user, libraryId);
    const extracted = await this.extraction.extract(absolutePath, format, { cover: false });
    const file = {
      title: extracted?.title ?? null,
      authors: (extracted?.authors ?? []).map((author) => author.name).filter(Boolean),
      seriesName: extracted?.seriesName ?? null,
      publishedYear: extracted?.publishedYear ?? null,
    };
    if (!extracted) return { file, candidates: [] };

    const providerIdentifiers = Object.fromEntries(
      [
        [MetadataProviderKey.GOOGLE, extracted.googleBooksId],
        ['goodreads', extracted.goodreadsId],
        ['amazon', extracted.amazonId],
        ['hardcover', extracted.hardcoverId],
        ['openLibrary', extracted.openLibraryId],
        ['kobo', extracted.koboId],
        ['comicvine', extracted.comicvineId],
        ['ranobedb', extracted.ranobedbId],
        ['lubimyczytac', extracted.lubimyczytacId],
        ['aladin', extracted.aladinId],
        ['itunes', extracted.itunesId],
        ['audible', extracted.audibleId],
        ['librofm', extracted.librofmId],
      ]
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim().length > 0)
        .map(([provider, id]) => [provider, id.trim()]),
    );
    const [identity] = await this.metadataOnlyBooks.findIdentityMatches(
      [
        {
          libraryId,
          title: file.title ?? '',
          authors: file.authors,
          ...(file.seriesName ? { series: { name: file.seriesName, ...(extracted.seriesIndex ? { position: extracted.seriesIndex } : {}) } } : {}),
          ...(file.publishedYear != null ? { publishedYear: file.publishedYear } : {}),
          isbns: [extracted.isbn10, extracted.isbn13].filter((isbn): isbn is string => !!isbn),
          providerIdentifiers,
        },
      ],
      { metadataOnly: true, includeSourceOnly: true, contentFilters: user.isSuperuser ? undefined : user.contentFilters },
    );
    if (!identity || identity.overflow) throw new ConflictException('Too many possible book matches; narrow the library before uploading');

    const candidates = identity.matches
      .map((match) => ({
        bookId: match.bookId,
        title: match.title,
        authors: match.authors,
        seriesName: match.seriesName,
        publishedYear: match.publishedYear,
        confidence: match.confirmed ? ('high' as const) : ('possible' as const),
        reasons: match.reasons,
      }))
      .sort((a, b) => Number(b.confidence === 'high') - Number(a.confidence === 'high') || a.bookId - b.bookId);
    return { file, candidates };
  }
}
