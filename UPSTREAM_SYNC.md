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

## Recovery

Stop deployment if migration replay or compatibility tests fail.

Restore the database snapshot before rerunning migrations. Do not run destructive migrations against production.
