# Security and verification backlog

This fork is a development baseline, not an approved production release. The application findings below are separate from publication safety: public repository visibility, possible secrets, private data, and deployment automation must be checked before publishing. Do not deploy until the open findings and verification gaps have been addressed.

## SEC-01: Metadata-only cover SSRF

- **Severity:** High. **Status:** Fixed and regression-tested in `a008aa657c634801fda870d2f7549c42fc9decb9`.
- **Affected:** [metadata-only-book.service.ts](../server/src/modules/book/metadata-only-book.service.ts), [safe-fetch.ts](../server/src/common/utils/safe-fetch.ts), [ssrf.utils.ts](../server/src/common/utils/ssrf.utils.ts).
- **Root cause and impact:** A caller-supplied cover URL was fetched without sufficient destination validation or download bounds, allowing a server-side request to internal destinations and excessive resource use.
- **Correction:** Cover downloads use pinned, destination-checked connections and validate every redirect, with a five-redirect limit, a 10-second overall deadline, a 20 MiB streaming limit, and actual image validation. Failure is logged and remains best effort after book creation. The general `safeFetch` helper has an unpinned mode; do not assume all callers have the same guarantee.
- **Coverage:** [metadata-only-cover.test.ts](../server/src/modules/book/metadata-only-cover.test.ts) covers valid images, private destinations, redirects, DNS, size, image validation and timeouts. Review the shared safe-fetch tests and run them after network changes.
- **Required action / deployment impact:** Keep the tests passing and review all caller-specific egress settings during the pending application review. The specific metadata-only cover finding is not itself an open deployment blocker.

## SEC-02: Upload adoption and folder-join content-filter bypasses

- **Severity:** Medium. **Status:** Fixed locally and committed in `fbefe4de11151d08830f1932b913b8d7ed019411`; follow-up security review remains incomplete.
- **Affected:** [metadata-only-identity.ts](../server/src/modules/book/metadata-only-identity.ts), [metadata-only-adoption.service.ts](../server/src/modules/upload/metadata-only-adoption.service.ts), [upload-session.service.ts](../server/src/modules/upload/upload-session.service.ts), [upload.service.ts](../server/src/modules/upload/upload.service.ts), [upload-processor.service.ts](../server/src/modules/upload/upload-processor.service.ts).
- **Root cause and impact:** Adoption could reveal hidden candidate metadata or attach a file to a hidden book. A normal library upload could also join an existing folder-backed book without checking its visibility.
- **Correction:** Adoption applies the requester's filters before candidate limits and linked-edition expansion, validates library access and visibility at selection and attachment, and preserves the superuser exemption. Folder joins check visibility under the folder-book lock and check content-filter clauses again during the database transaction before insertion. Content filtering does not replace library authorization.
- **Coverage:** [upload-adoption-visibility.e2e-spec.ts](../server/test/upload-adoption-visibility.e2e-spec.ts), [upload-adoption.e2e-spec.ts](../server/test/upload-adoption.e2e-spec.ts), [attachment-authorization.e2e-spec.ts](../server/test/attachment-authorization.e2e-spec.ts), and upload service unit tests. Previous targeted runs passed 216 unit and seven PostgreSQL-backed tests; see the handover for scope and commands.
- **Required action / deployment impact:** Reassess races and authorization on all attachment paths. SEC-04 is fixed separately below; do not interpret either fix as a complete closure of attachment security.

## SEC-03: Identity-resolution content-filter bypass

- **Severity:** Medium. **Status:** Fixed and regression-tested; independent confirmation still required.
- **Affected:** [metadata-only-book.service.ts](../server/src/modules/book/metadata-only-book.service.ts), [collection-following.service.ts](../server/src/modules/collection/collection-following.service.ts), [collection.service.ts](../server/src/modules/collection/collection.service.ts).
- **Root cause and impact:** `createInTransaction` called the shared matcher without the caller's content filters, and so did discovery listing. Collection and discovery paths could therefore reuse a hidden existing book or expose its identity or metadata.
- **Correction:** Direct creation, batch creation, discovery listing, confirmation, auto-add and retry match only books the requester can see. Scheduled checks use the filters of the collection's owner. When a hidden book is a confirmed match, the add is refused with `METADATA_ONLY_BOOK_UNAVAILABLE` and no book id, so the library does not gain a duplicate; superusers keep their exemption. The refusal does tell the requester that this title cannot be added, which is accepted.
- **Coverage:** [metadata-only-library.e2e-spec.ts](../server/test/metadata-only-library.e2e-spec.ts), `collection-following.service.test.ts` and `metadata-only-book.service.test.ts`.
- **Required action / deployment impact:** Confirm independently before production deployment.

## SEC-04: Attachment visibility change after lock-time check

- **Severity:** Medium. **Status:** Fixed and regression-tested; independent confirmation still required.
- **Affected:** [upload.service.ts](../server/src/modules/upload/upload.service.ts).
- **Root cause and impact:** Direct `addFileToBook` checked visibility under the file-operation lock, but `registerBookFile` did not check it again inside its database transaction. A concurrent change to the book's tags or genres could allow an attachment to a newly hidden book.
- **Correction:** `registerBookFile` takes the uploader's content filters and checks them again in the registration transaction, after locking the book row. A refused file that was just moved into place is removed. Generated-file callers pass no filters and behave as before.
- **Coverage:** The race cases in [upload-adoption-visibility.e2e-spec.ts](../server/test/upload-adoption-visibility.e2e-spec.ts).
- **Required action / deployment impact:** Confirm independently before production deployment.

## SEC-05: Publication and deployment verification

- **Severity:** Not rated. **Status:** Incomplete verification, not an accepted production risk.
- **Affected:** All reachable Git history, configuration and application attack surfaces.
- **Required action:** Complete a trusted local secret scan of all history and current tracked content, investigate all candidates without exposing values, inspect private ebooks and database dumps, and review authorization, file delivery/mutation, discovery and SSRF paths. The local environment did not have Gitleaks, TruffleHog, detect-secrets or Semgrep installed. A limited pattern scan is not equivalent to a dedicated scanner or a full audit. Inspect GitHub visibility and all deployment integrations separately before publication. Do not store credentials in this document.
- **Local review scope:** A limited pattern scan covered 34,432 reachable text blobs, skipping 102 binary blobs and nine blobs over 5 MiB. It reported 321 blob matches for credential-bearing database URLs and one private-key match in an attestation test fixture; these are candidates, not verified secrets. Historical extension checks found three ebook test fixtures and no matching database dump paths. This does not establish that the history contains no secrets, private data, or sensitive files.
- **Publication status:** The intended GitHub repository was public when checked. A Heroku GitHub Actions workflow exists and its inspected default-branch version uses manual dispatch, but separate Heroku auto-deployment settings were not verified. Do not publish until visibility, scan candidates, and all deployment triggers are independently checked.
- **Deployment impact:** Production security assessment and publication safety are not complete. Block deployment until completed.

## A11Y-01: Accessibility verification

- **Severity:** Not rated. **Status:** Partially verified.
- **Affected:** Library, collection, discovery review, match selection, attachment and following UI.
- **Evidence:** Targeted production-build axe, keyboard/dialog, mobile target and representative light/dark cover contrast checks were previously reported. Those checks do not certify every UI state; any untested contrast states remain open.
- **Required action / deployment impact:** Test representative workflows and error announcements with VoiceOver, NVDA or Orca; no manual screen-reader testing was available in the prior environment. Complete untested contrast and assistive-technology states before claiming full accessibility conformance or release readiness.

## Operational limitations

- Review and test migration replay against a disposable PostgreSQL instance; never run destructive tests against a shared or production database.
- The server production build was verified in an isolated worktree using existing dependencies. Previous pnpm automatic dependency verification encountered a postinstall failure and later succeeded; registry and dependency restoration must be assessed separately in the target environment.
- Provider discovery is bounded and not a complete bibliography. UI labels and counts do not certify the existence of files.
