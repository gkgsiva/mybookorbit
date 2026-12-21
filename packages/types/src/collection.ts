import type { CoverAspectRatio } from "./library";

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
};

export type CreateCollectionPayload = {
  name: string;
  icon: string;
  libraryId?: number;
  type?: CollectionType;
  authorId?: number;
  seriesId?: number;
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
