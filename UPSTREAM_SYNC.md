# Upstream synchronization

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

Modified upstream integration points:

- `server/src/db/schema/books.ts` documents the metadata-only-compatible location shape.
- `server/src/modules/book/book.module.ts` exports metadata-only and availability services.
- `server/src/modules/book/book.controller.ts` exposes metadata-only creation and guards file-only operations.
- `server/src/modules/collection/collection.controller.ts` and `collection.service.ts` expose discovery batch addition.
- `server/src/modules/scanner/scanner.repository.ts` prevents reconciliation from marking metadata-only records missing.

Assumptions:

- A metadata-only book has `status = present`, null location fields, and no `book_files` row.
- Metadata-only records do not acquire fake folders or placeholders.
- File-backed behavior remains unchanged and file operations require an attached file plus a valid physical location.
- Provider identifiers are stored in `book_provider_ids`; built-in provider ids remain on `book_metadata` for upstream compatibility.

After upstream updates, rerun collection migration replay, metadata-only creation/deduplication tests, scanner missing-resource tests, file download regressions, and the migration replay suite.

## File attachment adoption

Milestone 5 reuses the existing upload-session and book-file paths. Custom integration points:

- `server/src/modules/upload/upload.service.ts` adds metadata-only adoption to `addFileToBook`.
- `server/src/modules/upload/upload-session.service.ts` continues to own staged upload lifecycle and idempotency.
- `server/src/modules/upload/book-file-upload.controller.ts` exposes attachment on the existing book route.
- `client/src/features/book/components/detail/tabs/FilesTab.vue` and `AddBookFileModal.vue` expose attachment to authorized users.

No custom migration or upload table is added. Recovery still relies on existing staged uploads, file locking, hash duplicate checks, orphan-safe cleanup, and scanner reconciliation. Risks are concentrated in upstream changes to upload-session status, book location fields, `book_files`, primary-file selection, or the Files tab integration.

## Recovery

Stop deployment if migration replay or compatibility tests fail.

Restore the database snapshot before rerunning migrations. Do not run destructive migrations against production.
