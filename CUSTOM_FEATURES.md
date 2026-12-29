# Custom Features

For the coding-agent handover and known security limitations, see
[CODING_AGENT_HANDOVER.md](docs/CODING_AGENT_HANDOVER.md) and
[SECURITY_BACKLOG.md](docs/SECURITY_BACKLOG.md).

## Collection hierarchy

The collection hierarchy extension is isolated in:

- `server/src/db/schema/collection-hierarchy.ts`
- `server/src/modules/collection/`
- `client/src/features/collection/`
- `packages/types/src/collection.ts`

The extension reuses the upstream `collections`, `collection_books`, `libraries`, `books`, `authors`, and `book_series` tables. It does not duplicate core collection, book, file, author, or series records.

### Schema

`collection_hierarchy` stores:

- A collection id
- A nullable library id for legacy compatibility
- Collection type: `custom`, `author`, or `series`
- Optional author or series source ids
- Legacy assignment state
- Following and automatic-addition flags

Following and automatic addition default to disabled.

### Legacy collections

Migration `0190_add_collection_hierarchy.sql`:

- Creates one hierarchy row for every existing collection.
- Assigns one library when every existing membership belongs to that same library.
- Marks collections with no memberships or memberships spanning multiple libraries for explicit assignment.
- Never removes memberships or files.

The owner resolves legacy assignment in the collection editor. Incompatible memberships are shown before reassignment and are removed only with explicit confirmation.

### API

The collection controller extends existing collection routes with:

- Library-aware collection creation
- `GET /api/v1/collections/:id/library-assignment`
- `PATCH /api/v1/collections/:id/library-assignment`
- `GET /api/v1/collections/:id/source-books`

Collection create DTOs accept `libraryId`, `type`, `authorId`, `seriesId`, and `sourceName`. `sourceName` names an author or series instead of its id; one that does not exist yet is created in the same transaction as the collection.

`POST /api/v1/collections/match-books` takes up to 50 metadata items and returns the library books each one may be. The creation dialog uses it to say which books are in the library before anything is added. Items sent with `separateBook` are created next to similar titles, because the reader has seen those; a confirmed match (same provider record or ISBN) is still reused. Write operations require editor or owner access to the collection library. New memberships must belong to the collection library.

Public collection read sharing is preserved. Assigned public collections remain subject to the viewer's library access.

## Discovery previews

The add-books sheet offers Book, Author, and Series preview modes.

- Book previews reuse `useMetadataSearch` and `/api/v1/metadata-fetch/stream`.
- Author previews reuse `/api/v1/authors`.
- Series previews reuse `/api/v1/series`.
- Existing library matches reuse `/api/v1/books/search`, including file availability.

Preview-only actions do not create metadata-only books, files, or directories. Add-entire controls remain disabled.

## Modified upstream integration points

Milestones 1-3 modify:

- `server/src/db/schema/index.ts` to export the custom hierarchy schema.
- `server/src/modules/collection/*` for hierarchy, authorization, source lookup, and assignment.
- `packages/types/src/collection.ts` for shared collection fields.
- `client/src/features/collection/*` for library selection, typed creation, legacy assignment, and previews.
- `server/src/modules/book/book.repository.ts` to expose file availability in existing-library search results.

Core book and file storage schemas remain unchanged.

## Metadata-only books

Milestone 4 adds metadata-only records that belong to a library but have no `library_folder_id`, `folder_path`, or `book_files` rows.

### Custom modules

- `server/src/common/services/book-file-availability.service.ts` centralizes physical-location and file-operation checks.
- `server/src/modules/book/metadata-only-book.service.ts` creates metadata-only books, resolves provider/ISBN/title matches, and adds authors, series, provider ids, and covers.
- `server/src/modules/book/dto/create-metadata-only-book.dto.ts` validates direct metadata-only creation.
- `server/src/modules/collection/dto/discover-books.dto.ts` validates bounded discovery batch creation.

### API

- `POST /api/v1/books/metadata-only` creates or reuses one metadata-only book in an authorized library.
- `POST /api/v1/collections/:id/discover-books` accepts up to 100 metadata items or existing book ids per request. Metadata creation is processed in bounded chunks of 50; the client submits and retries bounded requests and reports progress.
- Ambiguous matches return `AMBIGUOUS_METADATA_ONLY_BOOK` candidates and require explicit confirmation.
- Repeated requests reuse exact matches and collection membership writes are idempotent. Metadata identity checks and creation are serialized per library in PostgreSQL to avoid concurrent duplicate records.

### File compatibility

The availability service distinguishes attached files, physical locations, readable/deliverable files, file-modifiable books, and metadata access. Missing-file reconciliation and scanner status updates exclude metadata-only books with no folder path. Metadata refresh, metadata editing, cover retrieval, collections, and library listing remain available.

File-dependent metadata-from-file, write-and-rename, and delivery paths reject metadata-only books gracefully. Metadata-only books can store and serve provider covers in the existing cover-slot infrastructure without changing file-backed cover behavior.

## File attachment adoption

Milestone 5 extends the existing book file upload workflow so a metadata-only book can receive an EPUB, PDF, audiobook, or comic file without creating a second book.

- Existing upload sessions with `target.kind = existing_book` reuse `UploadService.addFileToBook`.
- Metadata-only books are detected by null `library_folder_id` and `folder_path` values.
- The upload is validated, staged, hashed, moved through `UploadStorageService`, and recorded in `book_files`.
- Finalization adopts the existing book location, promotes the primary file using existing format priority rules, and sets the book status back to `present`.
- Library-wide file hashes prevent attaching the same file to multiple books.
- The existing Files tab and Add File modal provide the frontend attachment workflow.

The custom logic remains isolated in `UploadService.addFileToBook` and uses the existing upload session, storage, file repository, primary-file, and lock infrastructure. No new database migration is required.

Normal library uploads also check for metadata-only matches after staging the complete file:

- `GET /api/v1/uploads/:id/adoption-candidates` extracts embedded metadata and returns bounded candidates from the destination library.
- `POST /api/v1/uploads/:id/adoption` records an explicit existing-book choice or an explicit `null` choice to create a new book.
- Provider identifiers, ISBN, title, author, series, and publication year contribute to candidate discovery and confidence. Candidate discovery is limited to metadata-only books in the authorized destination library.
- The client uses upload sessions for normal library uploads, including files that fit in one request. It displays each possible match and never selects or merges a candidate automatically. With no candidate, upload completion follows the existing new-book path without prompting.

Selected-book completion uses the existing `addFileToBook` hash checks and file lock. If the file move succeeds but final session bookkeeping does not, startup recovery compares the staged file hash with the committed `book_files` row; it either completes the session or returns it to a retryable receiving state. This also covers direct existing-book upload sessions, which do not store a target library id. Interrupted request-body temp files are isolated by server process and removed on a later startup only after confirming that the owner process is no longer alive. An identical file already at its destination can be registered after a prior move/database-write failure without moving or overwriting it again. A different file at that path remains a conflict.

The disposable-PostgreSQL HTTP scenario in `server/test/upload-adoption.e2e-spec.ts` exercises metadata-only creation, candidate preview and selection, EPUB/PDF/audiobook attachment, EPUB/PDF reading, all three downloads, audiobook range streaming, metadata and collection preservation, duplicate rejection, and repeated scans. `server/test/upload-adoption-restart.e2e-spec.ts` uses real server processes and kills them during request staging, after staging but before completion, during an uncommitted file registration, and after file registration commits but before session finalization. Restart checks cover cleanup, safe retry, stable book identity, and retention of file bytes. Unit coverage also exercises these recovery branches.

## Bulk author and series discovery

Milestone 6 extends collection discovery with bounded bulk metadata-only addition.

- `POST /api/v1/collections/:id/discover-books` accepts up to 100 `CreateMetadataOnlyBookDto` items or existing book ids.
- Author and series collection submissions may include `authorId` or `seriesId`; mismatched source ids are rejected.
- The collection library is authoritative. Cross-library discovery items are rejected.
- Repeated submissions reuse exact provider matches and existing metadata-only or file-backed books.
- Collection membership writes are idempotent and the response reports selected, processed, newly created, existing reused, already-present, skipped, failed, and ambiguous counts.

The Add to Collection sheet supports Author and Series searches against existing library entities, paginated book retrieval, visible-page and all-discovered selection, deselection, and reviewed bulk submission. Adding discovered existing books by id preserves their file-backed records. Provider complete-bibliography discovery is not claimed: the current provider metadata APIs do not reliably expose complete author bibliographies or series catalogs.

`server/test/discovery-bulk.e2e-spec.ts` validates concurrent metadata-only identity resolution, provider cover storage and resolution, real HTTP collection creation and bulk addition, repeat submissions, series order, cross-library rejection, and preservation of an existing file-backed book against disposable PostgreSQL.

## Author and series following

Milestone 7 adds optional discovery to assigned author and series collections. Custom collections remain manual. New collections keep both `followingEnabled` and `autoAddEnabled` disabled until an owner explicitly changes them.

### Persistence and scheduling

- Migration `0192_collection_following.sql` adds the persisted `collection_discoveries` review history and last/next discovery state to `collection_hierarchy`. Migration `0193_collection_discovery_auto_added.sql` distinguishes automatic additions from user-approved additions.
- Discovery identities are unique per collection by normalized source/title and provider identifier. Existing `added` and `dismissed` rows are not reopened by later provider results.
- The Nest scheduler polls once per minute, loads at most 10 due collections per pass, and checks at most two concurrently. The default repeat interval is 24 hours, configured with `COLLECTION_DISCOVERY_INTERVAL_HOURS`; failed checks retry after one hour.
- Per-collection PostgreSQL session advisory locks coordinate manual checks, scheduled work, and multiple server instances. Each check explicitly releases its lock after work; PostgreSQL releases it when a worker connection closes unexpectedly. Provider calls do not keep a database transaction open.
- Disabling following clears the next scheduled check but preserves discovery records, books, memberships, metadata, and files.

### Discovery and review

- `PATCH /api/v1/collections/:id/following` changes follow and auto-add settings.
- `POST /api/v1/collections/:id/discoveries/check` requests a rate-limited manual check.
- `GET /api/v1/collections/:id/discoveries` returns a bounded, paginated history with existing-library match information.
- `POST /api/v1/collections/:id/discoveries/approve`, `/dismiss`, and `/retry` process selected discoveries.
- Owners with editor access can review pending metadata, confirm an existing-book match, approve, dismiss, or retry. Public viewers cannot change settings or process discoveries.
- Auto-add reuses `MetadataOnlyBookService` and existing library-scoped identity matching. It adds confident matches as metadata-only books and never downloads book files or changes reading status. Ambiguous matches remain pending for explicit review.
- Discovery history records provider identity, source author or series, provider candidate data, discovery timestamp, status, whether addition was automatic, added book, and failure message.

Identity lookup uses bounded, library-scoped provider, ISBN, title and alternate-title searches, author and series evidence, and linked editions in the same library. Conflicting edition information and possible title matches require review. The review offers an existing match or an explicit separate-book choice; the latter is rejected if the candidate set changes or a confirmed match appears. Migration `0194_discovery_resolution.sql` adds the decision type, library, conflicting book IDs, and resolution time to discovery history. Book creation, collection membership, and the final discovery decision commit together. A failed separate-book attempt keeps an unresolved decision for retry; if the server stops before that failure is recorded, the user must confirm again. If more than 100 candidates are found, resolution fails closed. Matching is heuristic and may miss variants. Upload adoption uses the same detector, restricted to metadata-only records, with an additional author-and-series candidate policy for explicit upload review.

Provider coverage is intentionally incomplete. Author discovery uses the bounded Audible releases result; series discovery uses bounded metadata-provider search. Provider pagination and completeness are not guaranteed, so absence from a response never removes books or memberships. Publication dates are copied only from provider data; discovery time is stored separately.

### Modified upstream integration points

- `server/src/app.module.ts`, `server/src/modules/collection/collection.module.ts`, `collection.controller.ts`, `collection.service.ts`, and `collection.repository.ts` wire the feature into existing collection access and membership behavior.
- `server/src/db/schema/collection-hierarchy.ts`, `server/src/db/schema/collection-discoveries.ts`, and `server/src/db/schema/index.ts` define additive following state and review history.
- `server/src/config/config.ts` and `server/src/config/env.validation.ts` define the discovery interval.
- `packages/types/src/collection.ts`, `client/src/features/collection/composables/useCollections.ts`, `client/src/views/CollectionView.vue`, `client/src/features/collection/components/CollectionFollowingPanel.vue`, and `client/src/locales/en.json` expose controls and review UI.

### Nullable book-location compatibility

Milestone 7's migration generation exposed a mismatch between migration `0191_metadata_only_books.sql` and the Drizzle book schema. `server/src/db/schema/books.ts` now represents `library_folder_id` and `folder_path` as nullable, matching the existing migration. `hasValidPhysicalLocation()` in `server/src/common/services/book-file-availability.service.ts` centralizes the physical-location guard. Scanner, file-write, delivery, reading, and related file-dependent paths filter or reject locationless books; metadata-only lookup and collection behavior remain available. Migration `0192` does not alter either book-location column.

Regression tests cover scanner folder lookup, read-aloud eligibility, generated file writes, OPDS delivery catalogs, and migration replay. The migration replay test requires `BOOKORBIT_RUN_MIGRATION_E2E=1` and a disposable PostgreSQL `DATABASE_URL`.

## Milestone 8 library-first UI

The library view now includes `client/src/features/collection/components/LibraryCollectionsPanel.vue`, which lists collections already assigned to the selected library and links to the existing collection route. Collection creation opened from this panel preselects that library. The existing create dialog accepts an optional description and suggests the selected author or series name when no collection name has been entered.

Grid and list book entries label a present book with no attached file as **No File Attached**. Books marked missing by the scanner retain the distinct missing-file state and warning. This does not change file storage, upload adoption, collection membership, or the existing collection-following and discovery review flows.

The library and collection browse toolbars expose **All Books**, **With Files**, and **Without Files** quick filters. The shared query API has an additive `attachedFile` filter field. It checks for a `book_files` row and supports the existing `isPresent` and `isMissing` operators, so filtering remains server-side and works with search, sorting, and pagination. The existing `fileAvailability` field remains based on scanner status to preserve saved filters. The filter controls preserve unrelated filter rules when switching or clearing availability.

The collection creation dialog now restores focus, focuses its name field on open, traps Tab navigation, and closes on Escape. No endpoint or database migration was added for these UI changes. Modified integration points include `client/src/views/HomeView.vue`, `client/src/views/CollectionView.vue`, `client/src/features/collection/components/CreateCollectionDialog.vue`, `client/src/features/book/components/AttachedFileFilterChips.vue`, `client/src/features/book/lib/attached-file-filter.ts`, the book grid/list cards, `client/src/features/book/lib/filter-fields.ts`, `packages/types/src/query.ts`, and `server/src/modules/book/book-query-builder.service.ts`.

The library panel reports each assigned collection's visible-book count, books with attached files, metadata-only books, scanner-missing books, and pending or failed discovery reviews. It also shows an aggregate review count for the selected library. These counts use the existing collection response; book counts remain distinct across file and linked-edition joins, while review counts are returned only for collections owned by the current user.

The selected-library view displays server-calculated counts for all known book records, books with attached files, metadata-only books, and scanner-missing books. The existing library stats response adds these counts and applies the caller's content filters; the pre-existing `totalBooks` field continues to count only present books. Collection and library summaries use bounded aggregate queries and do not load book lists into the browser. A recent-books shelf requests only five items from the selected library, sorts by newest addition, and collapses linked editions.

Author and series collection pages reuse the shared collection browse view and book cards. Author collections add source metadata and group list rows by series and standalone books. Series collections show source author information and known membership/file counts, with an explicit note that provider results may be incomplete. Both use the existing server-side collection query and pagination; author collections default-sort by series, position, and title, while series collections default-sort by position then title. Custom collections retain manual membership order, and any saved per-collection sort continues to take precedence. The collection-level **Add books** action opens a dialog for selecting existing books in the library. Source requests have a retry action, and no new endpoint or migration was added for this UI slice.

Modified frontend integration points in this slice include `client/src/features/library/components/LibrarySummaryPanel.vue`, `client/src/features/collection/components/LibraryCollectionsPanel.vue`, `client/src/features/collection/components/CollectionSourceOverview.vue`, `client/src/features/collection/components/AddToCollectionSheet.vue`, `client/src/features/book/components/list-page/BookListContent.vue`, `client/src/features/book/composables/useBookListPage.ts`, `client/src/views/HomeView.vue`, `client/src/views/CollectionView.vue`, and `client/src/locales/en.json`. No backend query, API contract, database schema, or migration changed. Full browser-based end-to-end/mobile checks and assistive-technology testing remain required before claiming complete Milestone 8 verification.

The existing book-file attachment dialog uses the shared Reka dialog primitives for keyboard focus management and accessible names. Discovery review actions and upload dialog controls have larger touch targets. The light-theme cover action now maintains text contrast, the metadata-only badge shares the cover's top-right badge stack to prevent overlap with series position, and the selected-cover marker and outline retain 3:1 contrast against representative white and black artwork in both themes. Production-build axe scans found no violations in the audited states; focused keyboard, dialog, and representative light/dark contrast checks were also performed. Manual screen-reader testing was unavailable and remains a release follow-up; this targeted verification is not accessibility certification. These changes do not alter upload APIs.

## Invite link with signup approval

One shared link (`/join/<token>`) lets people ask for an account. Each account starts inactive and waits under **Pending requests** on the Users page until someone with the Manage users permission approves or rejects it. Steps for admins are in [INVITES.md](docs/INVITES.md).

- `server/src/modules/signup-invite/` owns the routes under `/api/v1/signup-invites`, the link, and the requests.
- `server/src/db/schema/signup-invites.ts` with migration `0195_signup_invites.sql` adds `signup_invite_links` (at most one row) and `signup_requests`.
- `client/src/features/signup-invites/` holds the Users page card and the public `/join/<token>` page.
- `packages/types/src/signup-invite.ts` holds the shared response types.

Approval activates the account through `UserService.updateUser`; rejection deletes it through `UserService.deleteUser`. Permissions, library access, and content limits stay in the existing user editor.

## Book files in S3

One S3 folder per library and one per book under `siva/data/libraries/`, for running on Heroku. See [docs/HEROKU.md](docs/HEROKU.md) for behaviour and setup, and [UPSTREAM_SYNC.md](UPSTREAM_SYNC.md) for the code and its hooks in upstream files.

## Install button and offline reading

An install button, and books kept on the device for reading without a connection: one book, or a whole series or collection. Client code only, in `client/src/features/offline-reading/` and `client/src/features/pwa/`. See [OFFLINE_READING.md](docs/OFFLINE_READING.md).

## New-book alerts

Notifications for new books of followed collections and for MyAnonamouse downloads, in the app and through web push. See [NEW_BOOK_ALERTS.md](docs/NEW_BOOK_ALERTS.md). The code is in `server/src/modules/push/`, `server/src/modules/collection/followed-books-notifier.service.ts`, `server/src/modules/book-sources/mam-download-notifier.service.ts`, `client/public/push-worker.js` and `client/src/features/notifications/lib/push-device.ts`. Upstream files touched: `notification.service.ts` and `notification.module.ts`, the notification registry in `packages/types`, `NotificationPreferences.vue`, `useAuth.ts`, `useShellServices.ts`, `main.ts` and `vite.config.ts`.
An install button, and books kept on the device for reading without a connection: one book, or a whole series or collection. Collections and their book lists are copied too, so they can be browsed without a connection. Client code only, in `client/src/features/offline-reading/` and `client/src/features/pwa/`. See [OFFLINE_READING.md](docs/OFFLINE_READING.md).
