import { ConflictException, ForbiddenException } from '@nestjs/common';
import { EMPTY_CONTENT_FILTER_RULES } from '@bookorbit/types';
import { Test } from '@nestjs/testing';

import { MetadataOnlyBookService } from '../book/metadata-only-book.service';
import { LibraryService } from '../library/library.service';
import { MetadataExtractionService } from '../metadata/metadata-extraction.service';
import { MetadataOnlyAdoptionService } from './metadata-only-adoption.service';
import type { RequestUser } from '../../common/types/request-user';

describe('metadata-only upload adoption', () => {
  const user = { id: 1, isSuperuser: false, contentFilters: { ...EMPTY_CONTENT_FILTER_RULES, excludeTagIds: [17] } } as RequestUser;
  const extraction = { extract: vi.fn() };
  const libraries = { verifyAccess: vi.fn() };
  const books = { findIdentityMatches: vi.fn() };
  let service: MetadataOnlyAdoptionService;

  beforeEach(async () => {
    vi.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        MetadataOnlyAdoptionService,
        { provide: MetadataExtractionService, useValue: extraction },
        { provide: LibraryService, useValue: libraries },
        { provide: MetadataOnlyBookService, useValue: books },
      ],
    }).compile();
    service = module.get(MetadataOnlyAdoptionService);
  });

  it('passes provider identity to the shared matcher when embedded title is missing', async () => {
    extraction.extract.mockResolvedValue({ googleBooksId: ' provider-id ', authors: [] });
    books.findIdentityMatches.mockResolvedValue([{ matches: [], overflow: false }]);
    await expect(service.findCandidates(3, '/staged/book.epub', 'epub', user)).resolves.toMatchObject({ file: { title: null }, candidates: [] });
    expect(books.findIdentityMatches).toHaveBeenCalledWith(
      [expect.objectContaining({ libraryId: 3, title: '', providerIdentifiers: { googleBooks: 'provider-id' } })],
      { metadataOnly: true, includeSourceOnly: true, contentFilters: user.contentFilters },
    );
  });

  it('does not apply content filters to a superuser', async () => {
    extraction.extract.mockResolvedValue({ title: 'Book', authors: [] });
    books.findIdentityMatches.mockResolvedValue([{ matches: [], overflow: false }]);
    await service.findCandidates(3, '/staged/book.epub', 'epub', { ...user, isSuperuser: true });
    expect(books.findIdentityMatches).toHaveBeenCalledWith(expect.anything(), {
      metadataOnly: true,
      includeSourceOnly: true,
      contentFilters: undefined,
    });
  });

  it('fails closed on candidate overflow and checks library access before extracting metadata', async () => {
    libraries.verifyAccess.mockRejectedValueOnce(new ForbiddenException());
    await expect(service.findCandidates(3, '/staged/book.epub', 'epub', user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(extraction.extract).not.toHaveBeenCalled();
    extraction.extract.mockResolvedValue({ title: 'Book', authors: [] });
    books.findIdentityMatches.mockResolvedValue([{ matches: [], overflow: true }]);
    await expect(service.findCandidates(3, '/staged/book.epub', 'epub', user)).rejects.toBeInstanceOf(ConflictException);
  });
});
