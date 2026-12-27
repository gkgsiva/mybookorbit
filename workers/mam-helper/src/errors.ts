/** A failure that trying again will not fix. Its message is shown in BookOrbit. */
export class FinalError extends Error {}

export function messageOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  // fetch reports every network failure as "fetch failed" and keeps the reason in `cause`.
  const cause = error.cause instanceof Error ? error.cause.message : "";
  return cause ? `${error.message}: ${cause}` : error.message;
}
