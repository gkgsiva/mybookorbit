function nameKey(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Whether two spellings are one author or series name: case, accents, spacing and punctuation do not
 * count, so "J. K. Rowling" is "J.K. Rowling". Different words, or words in another order, do.
 */
export function isSameName(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = nameKey(a);
  return key !== "" && key === nameKey(b);
}
