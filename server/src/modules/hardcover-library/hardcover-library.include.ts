import { DEFAULT_HARDCOVER_LIBRARY_INCLUDE, type HardcoverLibraryInclude } from '@bookorbit/types';

/** The books a library mirrors, dropping options older versions stored (such as series of read books). */
export function includeOf(...parts: (Partial<HardcoverLibraryInclude> | undefined)[]): HardcoverLibraryInclude {
  const merged: Partial<HardcoverLibraryInclude> = Object.assign({}, DEFAULT_HARDCOVER_LIBRARY_INCLUDE, ...parts);
  return {
    lists: merged.lists !== false,
    wantToRead: merged.wantToRead !== false,
    allShelves: merged.allShelves === true,
    followedSeries: merged.followedSeries !== false,
  };
}
