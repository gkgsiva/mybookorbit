/** Fork feature: what build of the fork is running, what it is based on, and what it changed. */
export interface ForkRelease {
  version: string;
  date: string;
  title: string;
  pulls: number[];
  changes: string[];
}

export interface ForkInfoResponse {
  forkVersion: string;
  base: { name: string; version: string; commit: string; url: string };
  repository: string;
  /** From Heroku's dyno metadata when it is turned on; null elsewhere. */
  deployment: { commit: string | null; release: string | null; deployedAt: string | null };
  releases: ForkRelease[];
}
