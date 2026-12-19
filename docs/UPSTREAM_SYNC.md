# Merging a BookOrbit release into this fork

This fork adds Heroku and Amazon S3 support. The fork's code lives in its own files, and upstream files only carry small one-line hooks ("seams"). That keeps upstream merges small.

## Where the fork code lives

| Path                                                                                                                         | What it is                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/src/modules/cloud-storage/`                                                                                          | The whole cloud storage feature: S3 provider, sync loop, local cache, hydration interceptor, inbox sync, status API                                 |
| `server/src/modules/hardcover-library/`, `client/src/features/hardcover-library/`, `packages/types/src/hardcover-library.ts` | Create from Hardcover: a library built from a Hardcover account, matched to bucket files later (see `docs/HARDCOVER_LIBRARY.md`)                    |
| `server/src/modules/signup-invite/`, `client/src/features/signup-invites/`, `packages/types/src/signup-invite.ts`            | Invite link with approval: one shared `/join/<token>` link, signups wait in Pending requests on the Users page (see `docs/INVITES.md`)              |
| `server/src/modules/irc-download/`, `packages/types/src/irc-download.ts`                                                     | IRC book download ported from the Library app, used by the Hardcover library                                                                        |
| `client/src/features/offline-reading/`                                                                                       | Keep offline: books kept on the device for the web reader, with positions synced later (see `docs/OFFLINE_READING.md`)                              |
| `server/src/common/cloud-hooks.ts`                                                                                           | The hook registry that upstream code calls. All hooks are no-ops unless cloud storage is enabled                                                    |
| `server/src/db/cloud-schema/`, `server/src/db/cloud-migrations/`, `server/drizzle.cloud.config.ts`                           | Fork tables and migrations. They use their own ledger table (`drizzle.__drizzle_migrations_cloud`), so upstream migration numbering never conflicts |
| `server/src/scripts/cloud/`                                                                                                  | Heroku release and start scripts, cloud migrations runner, `push-folder` CLI                                                                        |
| `heroku.yml`, `app.json`, `.env.heroku.example`, `.github/workflows/heroku-container-deploy.yml`                             | Deployment                                                                                                                                          |
| `scripts/cloud/`                                                                                                             | The seam audit script and its reviewed-routes baseline                                                                                              |
| `docs/HEROKU.md`, `docs/UPSTREAM_SYNC.md`                                                                                    | Docs                                                                                                                                                |

Upstream never touches these paths, so they merge cleanly.

## The seams in upstream files

These are the only edits to upstream files. `node scripts/cloud/audit-fs-coupling.mjs` checks that each one is still present.

| File                                                                                                                  | Seam                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/src/app.module.ts`                                                                                            | `CloudStorageModule` in the imports list                                                                                                                                                                  |
| `server/src/common/utils/file-range-response.utils.ts`                                                                | `sendFileResponse` tries `cloudHooks.respondWithBookFile` first, then falls back to `sendLocalFileResponse` (the original body)                                                                           |
| `server/src/modules/book/book.service.ts`                                                                             | `getFileInfo` asks `cloudHooks.describeBookFile` before `stat`                                                                                                                                            |
| `server/src/modules/book/book.controller.ts`                                                                          | `return sendFileResponse(...)` in `serve`, `await sendFileResponse(...)` in `download`                                                                                                                    |
| `server/src/modules/audiobook/audiobook.controller.ts`                                                                | `return sendFileResponse(...)`                                                                                                                                                                            |
| `server/src/modules/scanner/scanner.service.ts`                                                                       | `runScan` calls `cloudHooks.syncLibrary` and skips the folder walk when it returns totals                                                                                                                 |
| `server/src/modules/scanner/file-watcher.service.ts`                                                                  | `startWatcher` returns early when `cloudHooks.enabled()`                                                                                                                                                  |
| `server/src/modules/book-dock/book-dock-watcher.service.ts`                                                           | `onApplicationBootstrap` returns early when `cloudHooks.enabled()`                                                                                                                                        |
| `server/src/modules/book-cover-store/book-cover-store.service.ts`                                                     | `cloudHooks.hydrateAppDataDir(...)` in `resolve` and `requireContext`                                                                                                                                     |
| `server/src/modules/file-write/file-write.service.ts`, `file-rename.service.ts`                                       | `cloudHooks.ensureBookFileLocal(file.id)` before a file is written or renamed, `cloudHooks.uploadChangedBookFiles(bookId)` after                                                                          |
| `server/src/config/config.ts`, `server/src/db/db.module.ts`                                                           | `DATABASE_POOL_MAX` sets the pool size (default 20, same as upstream)                                                                                                                                     |
| `Dockerfile`                                                                                                          | Copies `cloud-migrations` into `/deploy/cloud-migrations`; `ARG EXTRA_APK_PACKAGES` (curl for Heroku's release log)                                                                                       |
| `Dockerfile.heroku` (generated)                                                                                       | After any `Dockerfile` change run `node scripts/cloud/gen-heroku-dockerfile.mjs`; the audit fails while it is stale                                                                                       |
| `server/src/app.module.ts`, `packages/types/src/index.ts`                                                             | `ForkInfoModule` and `export * from "./fork-info"` (About this build page)                                                                                                                                |
| `client/src/router/index.ts`, `client/src/components/sidebar/SidebarFooterBar.vue`                                    | `/about-build` route and `<ForkVersionLink />` next to the version                                                                                                                                        |
| `CHANGELOG.md` (generated)                                                                                            | Edit `server/src/modules/fork-info/fork-changelog.ts`, then run `node scripts/cloud/gen-changelog.mjs`; the audit fails while it is stale                                                                 |
| `server/src/app.module.ts`                                                                                            | `HardcoverLibraryModule` in the imports list                                                                                                                                                              |
| `packages/types/src/index.ts`                                                                                         | `export * from "./hardcover-library"`                                                                                                                                                                     |
| `packages/types/src/index.ts`                                                                                         | `export * from "./irc-download"`                                                                                                                                                                          |
| `client/src/router/index.ts`                                                                                          | The `hardcover-library` route                                                                                                                                                                             |
| `client/src/views/HomeView.vue`                                                                                       | `<HardcoverLibraryButton>` in the library header actions, `<HardcoverFileFilter v-model="filter">` before the filter control, and their imports                                                           |
| `client/src/features/book/components/BookCoverCard.vue`, `BookListRow.vue`                                            | `useToDownload(() => props.book)`: a "To download" badge instead of MISSING for books of a Hardcover library                                                                                              |
| `client/src/features/book/components/detail/tabs/DetailsTab.vue`                                                      | `<HardcoverGetBookPanel>` (Get from IRC, Open in scurry) in place of the missing-files banner for books of a Hardcover library                                                                            |
| `client/src/features/library/components/LibraryCreatorModal.vue`                                                      | `<HardcoverCreateEntry>` in the header, its import and `handleHardcoverCreated`                                                                                                                           |
| `client/src/router/index.ts`, `client/src/router/guards/auth.guard.ts`, `client/src/App.vue`, `client/src/main.ts`    | Keep offline: the `/offline` route, `opensWithoutServer(to)` before the session wait, `!offlinePage` on the reconnect screen, `installOfflineProgressSync()`                                              |
| `client/src/lib/reading-progress.ts`                                                                                  | `fetchFileProgress` and `saveReadingProgress` go through `loadFileProgressWithOffline` / `saveProgressWithOffline`                                                                                        |
| `client/src/features/reader/epub/composables/useFoliate.ts`, `pdf-v4/PdfV4ReaderView.vue`, `ReaderView.vue`           | Kept copy first (`getOfflineFile(fileId)`, `fetchBookFileWithOffline(...)`); `fetchAllFonts().catch(...)` so a kept book opens offline                                                                    |
| `client/src/features/book/components/detail/tabs/DetailsTab.vue`, `ServerReconnectScreen.vue`, `SidebarFooterBar.vue` | `<OfflineKeepButton>`, `<OfflineBooksLink>`, `<OfflineBooksSidebarLink>`                                                                                                                                  |
| `client/src/lib/theme-styles.ts`, `client/public/theme-init.js`                                                       | `'/offline'` in `STANDALONE_ROUTE_PREFIXES` (the page is outside the app shell)                                                                                                                           |
| `client/vite.config.ts`                                                                                               | foliate precached (removed from `globIgnores`) and a `pdf-engine` runtime cache for the PDF WebAssembly                                                                                                   |
| `client/src/features/series/views/SeriesDetailView.vue`, `client/src/views/CollectionView.vue`                        | Keep offline for a whole series or collection: `<OfflineKeepAllButton>` next to Edit Metadata (series, in a flex wrapper) and first in the header actions (collection), and its import                    |
| `server/src/app.module.ts`, `packages/types/src/index.ts`                                                             | `SignupInviteModule` and `export * from "./signup-invite"` (invite link with approval)                                                                                                                    |
| `server/src/modules/auth/auth.service.ts`                                                                             | `register(dto, options)`: `options.invited` skips the open-registration check, `options.pending` creates the account with `active: false`, `options.afterCreate(tx, user.id)` runs inside the transaction |
| `client/src/router/index.ts`, `client/src/features/admin/UsersPage.vue`                                               | The `/join/:token` route, and `<SignupInvitesPanel @changed="reload" />` above the user list                                                                                                              |
| `client/src/lib/theme-styles.ts`, `client/public/theme-init.js`, `client/src/lib/__tests__/secret-input.spec.ts`      | `'/join'` in both standalone route lists; `JoinWithInvitePage.vue` in the allowed password forms                                                                                                          |
| `README.md`, `server/.env.example`                                                                                    | A short section and a commented block pointing to the cloud docs                                                                                                                                          |
| `server/package.json`, `pnpm-lock.yaml`                                                                               | AWS SDK dependencies and three `cloud:*` scripts                                                                                                                                                          |

## Merge steps

1. Add upstream once:

   ```bash
   git remote add upstream https://github.com/bookorbit/bookorbit.git
   ```

2. Fetch and merge the release on a branch:

   ```bash
   git fetch upstream --tags
   git checkout -b sync-upstream-vX.Y.Z main
   git merge vX.Y.Z   # or upstream/main
   ```

3. Resolve conflicts:
   - In a seam file, take upstream's version and re-apply the one-line seam from the table above.
   - If upstream renamed or moved the function a seam lived in, put the hook at the equivalent spot.
   - For `pnpm-lock.yaml`, take upstream's file and run `pnpm install` to re-add the AWS SDK packages.
   - For `server/package.json`, keep both sides' dependencies and scripts.

4. Check the seams and new routes:

   ```bash
   node scripts/cloud/audit-fs-coupling.mjs
   ```

   It fails if a seam disappeared. It also lists new routes that take a book or file id and are neither in the hydration table nor in `scripts/cloud/reviewed-routes.txt`. For each one, read the handler:
   - If it reads a book file from disk (not through `sendFileResponse`), add a rule to `HYDRATION_RULES` in `server/src/modules/cloud-storage/hydration-routes.ts`.
   - If it reads a folder under the app data path (covers, author images, avatars, fonts), add a rule with `appDataDir`.
   - If it only touches the database, it needs nothing.

   Once every listed route is handled, refresh the baseline:

   ```bash
   node scripts/cloud/audit-fs-coupling.mjs --write-baseline
   ```

5. Check for new app data folders. If upstream added a new folder under `APP_DATA_PATH` that must survive a restart, add it to `MIRRORED_APP_DATA_ROOTS` in `app-data-mirror.service.ts`.

6. Verify:

   ```bash
   pnpm install
   cd server && npx tsc --noEmit -p tsconfig.build.json
   npx vitest run src/modules/cloud-storage src/common
   cd .. && pnpm verify
   ```

7. Deploy to a staging app first if you have one. The release phase runs upstream migrations, then the fork's cloud migrations.

## How the hooks work

`server/src/common/cloud-hooks.ts` exports a `cloudHooks` object whose methods are no-ops by default. When `STORAGE_DRIVER` is `s3` or `filesystem`, `CloudHooksRegistrar` (in the cloud-storage module) registers the real implementations at startup. Upstream code calls `cloudHooks.*` directly, so no upstream constructor changes and no new providers need wiring in upstream modules. With `STORAGE_DRIVER` unset, the app behaves exactly like upstream.

Routes that read book files from disk are handled by a global interceptor, not by edits to each handler. The interceptor looks up the matched route in `HYDRATION_RULES` and downloads the needed files from S3 into the local cache before the handler runs. This is why new upstream routes need a quick review after each merge.
