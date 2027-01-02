# Upstream synchronization

Before syncing, review the [coding-agent handover](docs/CODING_AGENT_HANDOVER.md)
and [security backlog](docs/SECURITY_BACKLOG.md).

## Branch model

- Upstream base: `upstream/main`
- Custom fork branch: `my_own_bookorbit`

Keep custom commits separate and focused. Do not modify upstream migration history or unrelated upstream behavior.

## Before synchronization

1. Create a backup or disposable worktree.
2. Fetch upstream.
3. Rebase or merge `upstream/main` into `my_own_bookorbit`.
4. Prefer rebase for the custom development branch and preserve a merge-only fallback for shared branches.
5. Resolve Drizzle schema and migration conflicts explicitly.

## Schema changes

- The custom hierarchy is in `server/src/db/schema/collection-hierarchy.ts`.
- Add future schema changes through new Drizzle Kit migrations.
- Never edit existing upstream migration SQL or migration snapshots.
- Keep custom migration backfills in additive migrations and test against a representative copy.

## Compatibility checks

After synchronization, run:

```text
pnpm --filter @bookorbit/types build
cd server && pnpm test -- src/modules/collection/collection.service.test.ts src/modules/collection/collection.controller.test.ts src/modules/collection/collection.repository.test.ts src/modules/book/book.repository.test.ts
cd server && pnpm type-check
cd client && pnpm type-check
cd client && pnpm test -- src/features/collection/components/__tests__/AddToCollectionSheet.spec.ts src/features/book/composables/__tests__/useMetadataSearch.spec.ts
```

Also run migration generation in a disposable database and verify that existing collection memberships are preserved.

## Known integration risks

- Collection DTO and response fields may change upstream.
- Collection repository join shapes may change.
- Author and series list response shapes may change.
- Metadata provider search candidates may gain or change fields.
- Existing-library search response fields must retain `libraryId`, `title`, and `hasFiles`.
- Drizzle migrations and snapshots must be regenerated after upstream schema changes.

## Metadata-only compatibility

Milestone 4 uses migration `0191_metadata_only_books.sql` to make `books.library_folder_id` and `books.folder_path` nullable. Existing file-backed rows are unchanged.

The custom metadata-only implementation is isolated in:

- `server/src/common/services/book-file-availability.service.ts`
- `server/src/modules/book/metadata-only-book.service.ts`
- `server/src/modules/book/dto/create-metadata-only-book.dto.ts`
- `server/src/modules/collection/dto/discover-books.dto.ts`
- `client/src/features/collection/components/AddToCollectionSheet.vue`
- `client/src/features/collection/components/ProviderBookSheet.vue` with `composables/useAddProviderBook.ts`, `composables/useCollectionSourceName.ts` and `lib/provider-book.ts`
- `server/src/modules/book/metadata-only-provider-ids.ts`
- `packages/types/src/same-name.ts`

Modified upstream integration points:

- `server/src/db/schema/books.ts` documents the metadata-only-compatible location shape.
- `server/src/modules/book/book.module.ts` exports metadata-only and availability services.
- `server/src/modules/book/book.controller.ts` exposes metadata-only creation and guards file-only operations.
- `server/src/modules/collection/collection.controller.ts` and `collection.service.ts` expose discovery batch addition.
- `server/src/modules/scanner/scanner.repository.ts` prevents reconciliation from marking metadata-only records missing.
- `server/src/modules/library/library.repository.ts` detaches collections before it deletes their library.
- `client/src/views/HomeView.vue` and `CollectionView.vue` open the provider search.
- `patches/unzipper@0.12.5.patch` turns a read error on an archive that disappears into a rejection; unpatched, it ends the server process. Drop it when unzipper handles this itself.

Assumptions:

- A metadata-only book has `status = present`, null location fields, and no `book_files` row.
- Metadata-only records do not acquire fake folders or placeholders.
- File-backed behavior remains unchanged and file operations require an attached file plus a valid physical location.
- Ids of built-in providers are stored in the `book_metadata` columns, as upstream does; `book_provider_ids` holds only ids of external providers. A new built-in provider needs an entry in `metadata-only-provider-ids.ts`.

After upstream updates, rerun collection migration replay, metadata-only creation/deduplication tests, scanner missing-resource tests, file download regressions, and the migration replay suite.

## File attachment adoption

Milestone 5 reuses the existing upload-session and book-file paths. Custom integration points:

- `server/src/modules/upload/upload.service.ts` adds metadata-only adoption to `addFileToBook`.
- `server/src/modules/upload/metadata-only-adoption.service.ts` extracts file metadata and finds bounded, same-library candidates.
- `server/src/modules/upload/upload-session.service.ts` owns staged upload lifecycle, idempotency, candidate preview/selection, and restart recovery.
- `server/src/modules/upload/upload-session.controller.ts` exposes candidate preview and explicit selection on upload sessions.
- `server/src/modules/upload/upload-session.repository.ts` reads metadata-only targets and checks committed file hashes during recovery.
- `server/src/modules/upload/dto/select-upload-adoption.dto.ts` validates explicit candidate selection or `null` for a new book.
- `server/src/modules/upload/upload-storage.service.ts` isolates request temp files per process and removes stale process directories at startup.
- `server/src/modules/upload/book-file-upload.controller.ts` exposes attachment on the existing book route.
- `client/src/lib/upload-session.ts` includes candidate preview and selection before completing a normal library upload.
- `client/src/features/library/composables/useBookUpload.ts` routes normal library uploads through upload sessions, including small files.
- `client/src/features/library/components/BookUploadModal.vue` requires an explicit candidate or new-book choice when matches are found.
- `client/src/features/book/components/detail/tabs/FilesTab.vue` and `AddBookFileModal.vue` expose attachment to authorized users.

No custom migration or upload table is added. Adoption reuses existing staged uploads, file locking, hash duplicate checks, primary-file selection, and book identity. Candidate matching is bounded to metadata-only records in the authorized destination library; it never merges automatically. Recovery checks whether a selected-book file hash committed before restoring or completing a session, and an identical file already moved to its destination can be registered on retry without moving it again.

The disposable-PostgreSQL HTTP scenario in `server/test/upload-adoption.e2e-spec.ts` covers candidate lookup/selection, EPUB/PDF/audiobook attachment and delivery, collection and metadata preservation, duplicate rejection, and repeated scans. `server/test/upload-adoption-restart.e2e-spec.ts` runs the built server as a child process, kills it at request-staging and database-commit boundaries, restarts it, and verifies cleanup, retry, and attachment identity. Unit tests cover the startup recovery hook and hash checks. Remaining integration risks are upstream changes to upload-session status, book location fields, `book_files`, primary-file selection, metadata extraction, or the Files tab integration.

## Bulk author and series discovery

Milestone 6 keeps bulk discovery on existing collection and metadata-only paths:

- `server/src/modules/collection/dto/discover-books.dto.ts` extends bounded batch validation.
- `server/src/modules/collection/collection.service.ts` validates collection source/library scope and reports idempotent bulk outcomes.
- `server/src/modules/book/metadata-only-book.service.ts` remains the identity and creation authority.
- `server/src/modules/book-cover-store/book-cover-store.repository.ts` keeps metadata-only ebook cover slots active before file attachment; file-backed cover media detection is unchanged.
- `client/src/features/collection/components/AddToCollectionSheet.vue` adds author/series entity browsing and bulk selection.
- `client/src/locales/en.json` contains the discovery and result labels.

The discovery endpoint accepts at most 100 metadata items or existing book ids per request; metadata creation is internally processed in chunks of 50. The client paginates results, submits bounded requests, displays progress, and can retry failed batches. Existing book ids preserve file-backed records, while metadata-only identity checks and creation are serialized per library to prevent concurrent duplicates. No background job or new database table is introduced. The collection route reuses metadata-only batch creation and collection membership constraints. A future full provider bibliography implementation should preserve the existing route and add provider pagination, persisted progress, and retry state without changing core book/file schemas.

## Author and series following

Milestone 7 extends the existing collection hierarchy; it does not add a competing subscription model or replace metadata providers, metadata-only creation, or collection membership logic.

### Custom code and schema

- `server/src/modules/collection/collection-following.service.ts` runs manual and scheduled discovery, persists review outcomes through the collection repository, and delegates metadata-only addition to `MetadataOnlyBookService`.
- `server/src/db/schema/collection-discoveries.ts` adds persistent pending, added, dismissed, and failed discovery history.
- `server/src/modules/collection/dto/update-collection-following.dto.ts` and `collection-discovery-selection.dto.ts` validate follow settings and review actions.
- Migration `0192_collection_following.sql` adds discovery history and additive scheduler status fields to `collection_hierarchy`; `0193_collection_discovery_auto_added.sql` records whether a successful addition was automatic. Both are additive and leave existing migration files and book-location columns unchanged.
- `COLLECTION_DISCOVERY_INTERVAL_HOURS` controls the default 24-hour schedule. The Nest interval polls bounded due work and applies per-collection PostgreSQL session advisory locks. Locks coordinate server instances, do not hold open transactions during provider requests, are explicitly released after checks, and are released by PostgreSQL when the session connection closes unexpectedly.

### Modified upstream integration points

- `server/src/app.module.ts` and `server/src/modules/collection/collection.module.ts` register the scheduler service.
- `server/src/modules/collection/collection.controller.ts`, `collection.service.ts`, and `collection.repository.ts` add authenticated settings, check, status, approval, dismissal, retry, and persistence paths.
- `server/src/db/schema/collection-hierarchy.ts`, `server/src/db/schema/index.ts`, `server/src/config/config.ts`, and `server/src/config/env.validation.ts` extend hierarchy and configuration.
- `packages/types/src/collection.ts`, `client/src/features/collection/composables/useCollections.ts`, `client/src/features/collection/components/CollectionFollowingPanel.vue`, `client/src/views/CollectionView.vue`, and `client/src/locales/en.json` update the shared API shape and UI.
- Existing collection creation continues to initialize follow and auto-add to false. Unfollowing does not change collection memberships, book files, or reading state.

Discovery outcomes are idempotent by collection identity and provider identifier. Dismissed and added discoveries remain terminal; ambiguous matches remain pending and require user confirmation. The history distinguishes automatic additions from user-approved additions. Auto-add reuses existing library matching and metadata-only book creation, and never downloads files or overwrites user metadata. Provider coverage is incomplete: author discovery uses a bounded Audible result and series discovery uses bounded provider search. No provider response is treated as a complete bibliography, and publication fields are not inferred.

Near-title review uses `server/src/modules/book/metadata-only-identity.ts` for metadata-only creation, collection discovery, and upload adoption. Upload review restricts candidates to metadata-only records and additionally considers author-and-series matches. The bounded lookup uses the existing unaccented trigram index and same-library book links; separate-book confirmation rechecks the match snapshot inside the existing library advisory lock. Additive migration `0194_discovery_resolution.sql` stores the explicit decision and its conflict snapshot. Creation, membership, and final discovery status share a transaction under the collection lock; failure retries retain an unresolved separate decision when failure recording succeeds. Preserve the indexes, transaction boundaries, and library and collection locks when rebasing.

### Nullable book-location integration

The generated Milestone 7 schema diff also corrected an existing mismatch: `0191_metadata_only_books.sql` had made both book-location columns nullable, while `server/src/db/schema/books.ts` still declared them non-null. The Drizzle schema now matches the existing migration. `server/src/common/services/book-file-availability.service.ts` centralizes physical-location validation. Modified file-dependent paths include:

- `server/src/modules/scanner/scanner.repository.ts`
- `server/src/modules/audiobook/audiobook.service.ts` and `audiobook-up-next.repository.ts`
- `server/src/modules/book-consolidation/book-consolidation.repository.ts`, `book-merge/book-merge.repository.ts`, and `book-move/book-move.repository.ts`
- `server/src/modules/book-dock/book-dock-join.service.ts` and `book-dock.repository.ts`
- `server/src/modules/book-request/book-request.repository.ts`
- `server/src/modules/book/book.repository.ts`, `book/metadata-only-book.service.ts`, and `book/utils/assemble-book-cards.ts`
- `server/src/modules/file-write/bulk-rename.repository.ts` and `file-rename.repository.ts`
- `server/src/modules/koreader/koreader-catalog.service.ts`
- `server/src/modules/maintenance/missing-resources.repository.ts`
- `server/src/modules/opds/opds-book.service.ts`
- `server/src/modules/read-aloud/read-aloud-job.repository.ts`
- `server/src/modules/upload/generated-book-file.repository.ts`
- `server/src/modules/book/dto/book-detail.dto.ts`, `packages/types/src/book.ts`, and client book-detail/player consumers of nullable locations.

This correction preserves metadata-only records while requiring a valid physical location for scanner reconciliation, file writes, reading-from-file, and delivery operations. The migration replay regression test in `server/test/collection-following-migration.test.ts` is opt-in with `BOOKORBIT_RUN_MIGRATION_E2E=1`; use only a disposable PostgreSQL URL with permission to create and drop a temporary database.

### Compatibility validation

After synchronization, run the focused collection and file-availability suites, server and client type checks, and migration replay. Review provider interfaces and session advisory-lock behavior when upstream updates the collection repository, Drizzle driver, or metadata provider executor.

For the incremental Milestone 8 UI, also review changes to `LibraryStats`, collection membership counts, book-card `seriesName`/`addedAt` fields, collection default sorts, the author and series detail fetchers, and the `Manage Collections` sheet. The recent-books shelf uses the existing paginated library books route with `addedAt` sorting and linked-edition collapsing. Collection source overviews fetch author details or one library-scoped series-book result for series metadata; membership totals still come from the collection response. No backend endpoint or migration was added. Full browser/mobile verification is still outstanding.

The attachment dialog now uses Reka dialog primitives and labels its file controls; review upstream changes to `AddBookFileModal.vue` and its Files tab integration for focus restoration, upload progress, and dismissal behavior. Following review buttons have larger touch targets. The light-theme cover action uses a higher-contrast background, the metadata-only badge shares the top-right badge stack with the series badge, and the selected-cover marker and outline use a dark-theme contrasting tint. Recheck these interactions and cover contrast after syncing upstream. Production-build axe, keyboard/dialog behavior, and representative light/dark contrast were checked for Milestone 8; manual screen-reader testing was unavailable and remains a release follow-up.

## Invite link with signup approval

Custom code is isolated in `server/src/modules/signup-invite/`, `server/src/db/schema/signup-invites.ts`, `client/src/features/signup-invites/`, and `packages/types/src/signup-invite.ts`. Modified upstream integration points:

- `server/src/modules/auth/auth.service.ts`: `register(dto, options)` can skip the open-registration check, create the account inactive, and run `afterCreate` inside the same transaction.
- `server/src/app.module.ts` and `server/src/db/schema/index.ts` register the module and the schema.
- `client/src/features/admin/UsersPage.vue` renders `SignupInvitesPanel`.
- `client/src/router/index.ts`, `client/src/lib/theme-styles.ts`, and `client/public/theme-init.js` add `/join` as a standalone page.
- `client/src/lib/__tests__/secret-input.spec.ts` lists the page's password fields.

Migration `0195_signup_invites.sql` is additive. The fork's older `main` branch created the same two tables through its separate `cloud-migrations` folder (`0004_signup_invites`). `server/src/scripts/signup-invites-carryover.ts`, called from `server/src/scripts/migrate.ts`, handles a database that `main` has migrated: it sets those two tables aside, runs the migrations, and copies the rows into the new tables, so the link and pending requests are kept. If the migrations fail, it puts the tables back. Users need no special handling, because both branches share the same `users` table and migrations up to `0184`.

The Heroku release step (`runUpstreamMigrationsInSchema`) calls `withSignupInvitesCarryover` too, with `ledgerSchema` set to the app's schema. `main`'s `0004_signup_invites` is left out of `cloud-migrations`. `server/test/signup-invites-carryover.test.ts` covers the upgrade; it is opt-in with `BOOKORBIT_RUN_MIGRATION_E2E=1` and a disposable PostgreSQL URL.

After synchronization, run the `signup-invites` and `users-admin-lifecycle` end-to-end suites.

## Heroku and S3 storage

See [docs/HEROKU.md](docs/HEROKU.md) for what it does. With `STORAGE_DRIVER` unset, every hook is a no-op and BookOrbit behaves like upstream.

Files that upstream never touches:

- `server/src/modules/cloud-storage/`: S3 provider, library and book folders, sync loop, local cache, scan, status API.
- `server/src/common/cloud-hooks.ts`: the hooks that upstream code calls.
- `server/src/db/cloud-schema/`, `server/src/db/cloud-migrations/`, `server/drizzle.cloud.config.ts`: tables with their own migration ledger, so upstream numbering never clashes. Generate with `pnpm --filter server cloud:db:generate`. `0000` is the one `main` already ran on the live database; never change it.
- `server/src/scripts/cloud/`, `scripts/cloud/`, `heroku.yml`, `app.json`, `Dockerfile.heroku` (generated by `node scripts/cloud/gen-heroku-dockerfile.mjs` after each `Dockerfile` change).
- `client/src/features/book/components/detail/files/BookCloudFolder.vue` and `useBookCloudFolder.ts`.

The hook calls in upstream files are listed in `SEAMS` in `scripts/cloud/audit-fs-coupling.mjs`. After each merge run:

```text
node scripts/cloud/audit-fs-coupling.mjs
cd server && npx vitest run src/modules/cloud-storage
cd server && npx vitest run -c vitest.config.e2e.ts test/cloud-storage-folders.e2e-spec.ts
```

The audit fails when a hook is gone, and lists new routes that take a book or file id. Read each of those handlers: one that opens a book file or an app data folder from disk needs a rule in `hydration-routes.ts`, the others need nothing. Then refresh the list with `--write-baseline`. A new folder under `APP_DATA_PATH` that must survive a restart belongs in `MIRRORED_APP_DATA_ROOTS` in `app-data-mirror.service.ts`.

The end-to-end test uses a local folder as the bucket. Set `E2E_STORAGE_DRIVER=s3` with `S3_ENDPOINT`, `S3_BUCKET_NAME` and keys to run it against an S3-compatible server instead.

## Files for books from the bucket, IRC, MyAnonamouse and scurry

See [docs/GET_BOOK_FILES.md](docs/GET_BOOK_FILES.md). The only stored setting is the MyAnonamouse switch, `mam_downloads_enabled` in `app_settings`, off by default (`mam-switch.service.ts`). Books made from bucket files use the tables `cloud_bucket_files` and `cloud_bucket_file_books` (cloud migration `0002`), which can be emptied at any time: the bucket is then read again.

- Own files: `server/src/modules/book-sources/`, `server/src/modules/irc-download/`, `server/src/modules/cloud-storage/bucket-files.service.ts`, `book-file-store.ts` and `server-files*.ts` beside it, `client/src/features/book-sources/`.
- MyAnonamouse: `mam*.ts` in `server/src/modules/book-sources/`, `cloud-storage/helper-mailbox.service.ts` and the helper in `workers/mam-helper/`, which runs beside qBittorrent. They exchange the JSON files described in `packages/types/src/mam-download.ts` through `<S3_BASE_FOLDER>/downloads/`; change both sides together. Downloads under way are in `cloud_mam_downloads` (cloud migration `0003`). `ci.yml` and the root `package.json` run the helper's checks.
- The book server is `rclone serve s3` on the owner's server, read with the S3 provider. Set `E2E_RCLONE` to an rclone program to run the end-to-end test against the real one instead of a stand-in.
- Every file is added through `UploadService.addFileToBook`, like a file from the browser.
- `BookMetadataFetchOrchestratorService.scheduleRequestedBooks` and `readOpfFromZip` in `epub.ts` are additions to upstream files. `BookRepository.deleteByIdsAndInvalidateScanState` also deletes books that are in no folder.
- Used in `app.module.ts`, `FilesTab.vue`, `RequestsSettings.vue`, `LibrarySummaryPanel.vue` and `router/index.ts`; the calls are in `SEAMS`.
- Test: `cd server && npx vitest run -c vitest.config.e2e.ts test/book-sources.e2e-spec.ts test/bucket-books.e2e-spec.ts test/mam-downloads.e2e-spec.ts` (the first has its own IRC server, the last runs the real helper against stand-ins for MyAnonamouse and qBittorrent; `E2E_STORAGE_DRIVER=s3` works as above).

## Install button and offline reading

See [docs/OFFLINE_READING.md](docs/OFFLINE_READING.md). It is client code, with no route, table or setting on the server. One server edit: `CreateAnnotationDto` and `annotation.service.ts` take an optional `highlightedAt`, so a highlight made offline keeps its date.

- Own files: `client/src/features/offline-reading/`, `client/src/features/pwa/components/`, `client/src/features/pwa/lib/`.
- `client/src/main.ts` calls `installOfflineReading()` before the session starts and loads `useInstallPrompt`, which upstream has but does not use.
- `client/src/lib/reading-progress.ts` passes position reads and saves through `offline-progress.ts`.
- `useAnnotations.ts`, `useBookmarks.ts`, `usePdfBookmarks.ts` and `useFileAnnotations.ts` in the reader pass their requests through `marksWithOffline()`. It reads the request path and body, so check `offline-marks.ts` when upstream changes the bookmark or annotation routes.
- `useFoliate.ts` and `PdfV4ReaderView.vue` open the kept copy first; `ReaderView.vue` opens a book when the font list cannot be fetched.
- `auth.guard.ts`, `App.vue` and `ServerReconnectScreen.vue` let the offline pages open while the server is out of reach, and `auth.guard.ts` sends the normal library pages to them when there is no network; `useAuth.ts` forgets the offline user on sign-out.
- `BookCoverCard.vue` and `BookListRow.vue` show `KeptOfflineBadge` on books kept on this device.
- `/offline` and the pages under it are in `router/index.ts`; `/offline` is also in the standalone prefixes of `theme-styles.ts` and `theme-init.js`.
- Buttons are in `DetailsTab.vue`, `SeriesDetailView.vue`, `CollectionView.vue` and `SidebarFooterBar.vue`.
- `client/vite.config.ts` precaches the EPUB reader and caches the PDF engine.

These calls are also in `SEAMS` in `scripts/cloud/audit-fs-coupling.mjs`.

## Interface text split

`client/src/i18n/index.ts` no longer imports `en.json`; `client/build/vite-plugin-interface-text.ts` loads its parts with the code that uses them. If upstream changes `i18n/index.ts` or the `codeSplitting` groups in `client/vite.config.ts`, keep `interfaceTextPlugin()` and `interfaceTextChunks()`. See [LOCALIZATION.md](docs/LOCALIZATION.md#how-english-text-is-loaded).

## Switch-over from main

`server/src/scripts/switch-over.ts` empties the library of a database that `main` has used and keeps the accounts and settings. Every new table, including those from upstream, needs a keep or wipe decision in `switch-over-tables.ts`; its unit test fails otherwise. See [SWITCH_OVER.md](docs/SWITCH_OVER.md). Remove the scripts once the live app has switched.

## Recovery

Stop deployment if migration replay or compatibility tests fail.

Restore the database snapshot before rerunning migrations. Do not run destructive migrations against production.

## Milestone 8 library-first UI

`client/src/features/collection/components/LibraryCollectionsPanel.vue` adds library-scoped collection navigation using the existing `GET /api/v1/collections` response and collection route. `CreateCollectionDialog.vue` accepts an optional initial library id and description; the global sidebar flow remains compatible because both props are optional. `HomeView.vue` adds the panel and selected-library summary only when a specific library is open and gates collection creation using existing library access information. `LibrarySummaryPanel.vue` displays aggregate counts fetched by the existing library stats request and a five-book recent shelf from the existing paginated library-books route.

`client/src/features/book/components/BookCoverCard.vue` and `BookListRow.vue` distinguish metadata-only records with a **No File Attached** label while retaining the existing scanner-missing badge. The metadata-only badge shares the series/lock badge stack to prevent overlap. `AttachedFileFilterChips.vue` exposes All Books, With Files, and Without Files in library and collection toolbars; `attached-file-filter.ts` changes only attachment-presence rules while preserving other search filters. `packages/types/src/query.ts` and `client/src/features/book/lib/filter-fields.ts` add the `attachedFile` filter field; `server/src/modules/book/book-query-builder.service.ts` evaluates it with an `exists` check on `book_files`. The older `fileAvailability` rule remains tied to `books.status`, so previously saved scanner-status filters retain their meaning.

The creation dialog restores focus, traps keyboard navigation, and closes on Escape. The shared collection view labels author, series, and custom collections, and selects a type-aware default sort while retaining saved user sorts and custom membership order. Author collections show source metadata and group list rows by series/standalone; series collections show source-author metadata and collection membership/file counts. The existing collection response adds distinct visible-book counts by attachment and scanner status, plus a pending/failed discovery count restricted to owned collections. The existing library stats response adds known-book, attached-file, metadata-only, and scanner-missing counts; `totalBooks` retains its existing present-book meaning. These stats honor user content filters, except for principals that see all libraries, matching library-list behavior. No migration or new endpoint accompanies this slice; the shared query field and response fields are additive contracts. Watch for upstream changes to the library stats contract and aggregation, static filter-field unions, `FIELD_OPERATORS`, filter-field catalogs, query-builder rule dispatch, collection joins, browse toolbar composition, sort preferences, and the book card series fields. Browser-based end-to-end/mobile and full accessibility verification remain outstanding.

## Reader's manual

The page is isolated in `client/src/features/user-manual/`. Modified upstream files: `client/src/router/index.ts` (route `/manual`), `client/src/components/sidebar/SidebarDock.vue` (Help menu), `client/src/features/command-palette/composables/useCommandPaletteResults.ts` (search action) and `client/src/locales/en.json`. After a sync, check that the labels in bold in `user-manual.md` still match `en.json`.

## KOReader plugin: collections only

The KOReader catalog lists only books in the reader's own or shared collections.

- Server: `collectionsOf` in `KoreaderCatalogService.resolveVisibility` sits beside upstream's `excludeAudioOnly` and is applied wherever that one is, through `server/src/common/utils/visible-collection-books-sql.utils.ts`. New upstream catalog lists must pass `narrowing(visibility)` too. `server/test/koreader-collections-only.e2e-spec.ts` covers it.
- Plugin: `bookorbit_places.lua` names the places on offer. `bookorbit_board_store.lua`, `bookorbit_board_edit.lua`, `bookorbit_menu_sheet.lua`, `bookorbit_catalog_lists.lua` and `bookorbit_list_pages.lua` leave out Library, Authors, Series and SmartScopes.
- `PLUGIN_VERSION` in `main.lua` is raised by hand here. After a merge it must be higher than both sides, or devices do not download the new plugin. Regenerate the template with `koreader-plugin/l10n/extract.sh`.
