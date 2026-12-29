import { toDateKeyInTimeZone } from '../../common/utils/timezone.utils';
import type { WantedBook } from './book-sources.repository';
import type { FileDetails } from './bucket-file-details';
import { authorKey, guessFromName, isSameTitle, mayBeSameTitle } from './bucket-name-guess';
import { has, normalizeWords, surname, wordSet } from './match-text';

/** Night starts at this hour of the server's clock. */
const NIGHT_HOUR = 3;

/** The date, in this time zone, of the night a moment belongs to: before three o'clock it is still the night before. */
export function nightOf(moment: Date, timeZone: string): string {
  return toDateKeyInTimeZone(new Date(moment.getTime() - NIGHT_HOUR * 60 * 60_000), timeZone);
}

function sameAuthor(book: WantedBook, authors: string[]): boolean {
  const names = wordSet(authors.join(' '));
  return book.authors.some((author) => {
    const name = surname(author);
    return name !== null && has(names, name);
  });
}

/** Tells "Dune: Part 2" from "Dune". */
const numbersIn = (title: string) => (normalizeWords(title).match(/\d+/g) ?? []).sort().join(' ');

/**
 * Whether a file whose name fits a book is surely that book, for adding it without a person looking. A name
 * alone also fits a neighbour: "Frank Herbert - Dune Messiah" scores well for "Dune". So the title has to
 * agree as a whole, going by what is inside the file or, when that says nothing, by the name.
 */
export function isSurely(book: WantedBook, key: string, inside: FileDetails | null): boolean {
  if (book.authors.length === 0) return false;
  const named = guessFromName(key, new Set(book.authors.map(authorKey)));
  if (inside && inside.authors.length > 0 && !sameAuthor(book, inside.authors)) return false;
  const { title, seriesName, seriesIndex } = inside ?? named;
  if (book.seriesIndex && seriesIndex && seriesName && book.seriesName && isSameTitle(seriesName, book.seriesName)) {
    if (Number(seriesIndex) !== Number(book.seriesIndex)) return false;
  }
  if (isSameTitle(title, book.title)) return true;
  // "Mistborn" may be short for any book of the series Mistborn.
  const isSeries = [title, book.title].some((text) => [seriesName, book.seriesName].some((name) => name && isSameTitle(text, name)));
  return !isSeries && numbersIn(title) === numbersIn(book.title) && mayBeSameTitle(title, book.title);
}
