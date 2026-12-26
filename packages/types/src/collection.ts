import type { CoverAspectRatio } from "./library";
import type { MetadataCandidate } from "./metadata-fetch";

export type CollectionType = "custom" | "author" | "series";

export type Collection = {
  id: number;
  userId: number;
  name: string;
  icon: string | null;
  description: string | null;
  isPublic: boolean;
  isOwner: boolean;
  /** The grid's tile shape, set by the owner. Square also draws each book that has an audiobook as that audiobook. */
  coverAspectRatio: CoverAspectRatio;
  syncToKobo: boolean;
  displayOrder: number;
  bookCount: number;
  /** `bookCount` with linked editions counted once. */
  workCount?: number;
  booksWithFiles?: number;
  metadataOnlyBooks?: number;
  missingPhysicalFileBooks?: number;
  pendingDiscoveryCount?: number;
  memberCount?: number;
  createdAt: string;
  updatedAt: string;
  libraryId: number | null;
  type: CollectionType;
  authorId: number | null;
  seriesId: number | null;
  legacyAssignmentRequired: boolean;
  followingEnabled: boolean;
  autoAddEnabled: boolean;
  lastDiscoveryAt?: string | null;
  lastDiscoveryStatus?: "complete" | "partial" | "failed" | null;
};

export type CollectionDiscoveryStatus = "pending" | "added" | "dismissed" | "failed";

export type CollectionDiscoveryConfirmation = {
  discoveryId: number;
  bookId?: number;
  separateFromBookIds?: number[];
};

/** A library book that may be the same book as a provider result. */
export type LibraryBookMatch = {
  bookId: number;
  title: string;
  authors: string[];
  seriesName: string | null;
  seriesIndex: string | null;
  publishedYear: number | null;
  hasFiles: boolean;
  /** `provider`, `isbn`, `title`, `similar-title`, `author`, `series` or `linked-edition`. */
  reasons: string[];
  /** The same provider record or ISBN, with nothing that speaks against it. */
  confirmed: boolean;
};

/** The answer of `POST /collections/match-books` for one book, in the order they were asked. */
export type LibraryBookMatches = {
  matches: LibraryBookMatch[];
};

export type CollectionDiscovery = {
  id: number;
  collectionId: number;
  authorId: number | null;
  seriesId: number | null;
  provider: string;
  providerId: string;
  candidate: MetadataCandidate;
  status: CollectionDiscoveryStatus;
  autoAdded: boolean;
  discoveredAt: string;
  addedBookId: number | null;
  error: string | null;
  existingBookStatus: "new" | "existing" | "ambiguous";
  existingBookId: number | null;
  existingBookIds: number[];
  existingBookMatches: LibraryBookMatch[];
  existingMatchOverflow: boolean;
  existingHasFiles: boolean | null;
};

export type CollectionDiscoveryPage = {
  items: CollectionDiscovery[];
  total: number;
  limit: number;
  offset: number;
};

export type CreateCollectionPayload = {
  name: string;
  icon: string;
  libraryId?: number;
  type?: CollectionType;
  authorId?: number;
  seriesId?: number;
  /** Names the author or series instead of its id. One the server does not know yet is created with the collection. */
  sourceName?: string;
  description?: string;
  isPublic?: boolean;
  coverAspectRatio?: CoverAspectRatio;
  syncToKobo?: boolean;
};

export type CollectionSummary = {
  id: number;
  name: string;
  bookCount: number;
};
