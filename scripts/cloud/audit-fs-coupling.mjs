#!/usr/bin/env node
// Run after merging a BookOrbit release: node scripts/cloud/audit-fs-coupling.mjs
// 1. Fails if a cloud-storage seam disappeared from an upstream file during the merge.
// 2. Lists routes that take a book or file id and are not in the hydration table, for review.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const src = join(root, "server/src");

const SEAMS = [
  ["server/src/app.module.ts", "CloudStorageModule"],
  ["server/src/common/utils/file-range-response.utils.ts", "cloudHooks.respondWithBookFile"],
  ["server/src/modules/book/book.service.ts", "cloudHooks.describeBookFile"],
  ["server/src/modules/book/book.controller.ts", "return sendFileResponse("],
  ["server/src/modules/book/book.controller.ts", "await sendFileResponse("],
  ["server/src/modules/audiobook/audiobook.controller.ts", "return sendFileResponse("],
  ["server/src/modules/scanner/scanner.service.ts", "cloudHooks.syncLibrary"],
  ["server/src/modules/scanner/file-watcher.service.ts", "cloudHooks.enabled()"],
  ["server/src/modules/book-dock/book-dock-watcher.service.ts", "cloudHooks.enabled()"],
  ["server/src/modules/book-cover-store/book-cover-store.service.ts", "cloudHooks.hydrateAppDataDir"],
  ["server/src/modules/book-cover-store/book-cover-store.service.ts", "cloudHooks.hydrateAppDataFile"],
  ["server/src/modules/file-write/file-write.service.ts", "cloudHooks.ensureBookFileLocal"],
  ["server/src/modules/file-write/file-write.service.ts", "cloudHooks.uploadChangedBookFiles"],
  ["server/src/modules/file-write/file-rename.service.ts", "cloudHooks.ensureBookFileLocal"],
  ["server/src/modules/file-write/file-rename.service.ts", "cloudHooks.uploadChangedBookFiles"],
  ["Dockerfile", "/deploy/cloud-migrations"],
  ["heroku.yml", "web: Dockerfile.heroku"],
  ["server/src/db/db.module.ts", "config.get<number>('db.poolMax')"],
  ["server/src/config/config.ts", "DATABASE_POOL_MAX"],
  ["server/src/modules/seed/cleanup.service.ts", "table_schema = current_schema()"],
  ["server/src/modules/app-info/app-info.service.ts", "cloudHooks.librariesFolder"],
  ["server/src/modules/library/library.service.ts", "cloudHooks.newLibraryPath"],
  ["server/src/modules/library/library.service.ts", "cloudHooks.libraryCreated"],
  ["server/src/modules/library/library.controller.ts", "DeleteLibraryDto"],
  ["server/src/modules/book/metadata-only-book.service.ts", "cloudHooks.bookCreated"],
  ["server/src/modules/book/book.service.ts", "cloudHooks.bookFilesRemoved"],
  ["server/src/modules/upload/upload.service.ts", "cloudHooks.bookFolderName"],
  ["server/src/modules/upload/upload.service.ts", "cloudHooks.storeNewBookFile"],
  ["server/src/modules/upload/upload.service.ts", "cloudHooks.storeUploadedBook"],
  ["server/src/modules/book-move/book-move-executor.service.ts", "cloudHooks.ensureBookLocal"],
  ["server/src/modules/book-move/book-move-executor.service.ts", "cloudHooks.booksRearranged"],
  ["server/src/modules/book-merge/book-merge.planner.ts", "cloudHooks.ensureBookLocal"],
  ["server/src/modules/book-merge/book-merge.executor.ts", "cloudHooks.booksRearranged"],
  ["client/src/features/settings/composables/useAppInfo.ts", "cloudStorage.value = data.cloudStorage"],
  ["client/src/features/library/composables/useLibraryCreator.ts", "inCloud.value"],
  ["client/src/features/library/components/LibraryCreatorModal.vue", "useLibraryCreator({ cloudStorage: inCloud })"],
  ["client/src/features/settings/LibrariesSettings.vue", "?deleteFiles=true"],
  ["client/src/features/book/components/detail/tabs/FilesTab.vue", "<BookCloudFolder"],
  ["server/src/app.module.ts", "BookSourcesModule"],
  ["client/src/features/book/components/detail/tabs/FilesTab.vue", "<GetBookPanel"],
  ["client/src/features/library/components/LibrarySummaryPanel.vue", "<MatchFilesLink"],
  ["client/src/features/settings/RequestsSettings.vue", "<MamSwitchCard"],
  ["client/src/router/index.ts", "library-bucket-files"],
  ["client/src/features/library/components/LibrarySummaryPanel.vue", "<CreateBooksLink"],
  ["client/src/router/index.ts", "library-new-books"],
  ["server/src/modules/book-metadata-fetch/book-metadata-fetch-orchestrator.service.ts", "scheduleRequestedBooks"],
  ["server/src/modules/metadata/lib/epub.ts", "readOpfFromZip"],
  ["client/src/main.ts", "installOfflineReading()"],
  ["client/src/main.ts", "useInstallPrompt"],
  ["client/src/App.vue", "worksWithoutServer(route.name)"],
  ["client/src/lib/reading-progress.ts", "loadFileProgressWithOffline("],
  ["client/src/lib/reading-progress.ts", "saveProgressWithOffline("],
  ["client/src/features/reader/epub/composables/useAnnotations.ts", "marksWithOffline("],
  ["client/src/features/reader/epub/composables/useBookmarks.ts", "marksWithOffline("],
  ["client/src/features/reader/pdf-v4/composables/usePdfBookmarks.ts", "marksWithOffline("],
  ["client/src/features/reader/shared/composables/useFileAnnotations.ts", "marksWithOffline("],
  ["server/src/modules/annotation/annotation.service.ts", "dto.highlightedAt"],
  ["client/src/features/reader/ReaderView.vue", "fetchAllFonts().catch"],
  ["client/src/features/reader/epub/composables/useFoliate.ts", "getOfflineFile("],
  ["client/src/features/reader/pdf-v4/PdfV4ReaderView.vue", "fetchBookFileWithOffline("],
  ["client/src/router/guards/auth.guard.ts", "opensWithoutServer(to)"],
  ["client/src/router/guards/auth.guard.ts", "offlineStandIn(to)"],
  ["client/src/features/book/components/BookCoverCard.vue", "<KeptOfflineBadge"],
  ["client/src/features/book/components/BookListRow.vue", "<KeptOfflineBadge"],
  ["client/src/features/auth/composables/useAuth.ts", "clearOfflineOwner()"],
  ["client/src/features/auth/components/ServerReconnectScreen.vue", "<OfflineBooksLink"],
  ["client/src/features/book/components/detail/tabs/DetailsTab.vue", "<OfflineKeepButton"],
  ["client/src/features/series/views/SeriesDetailView.vue", "<OfflineKeepAllButton"],
  ["client/src/views/CollectionView.vue", "<OfflineKeepAllButton"],
  ["client/src/components/sidebar/SidebarFooterBar.vue", "<OfflineBooksSidebarLink"],
  ["client/src/components/sidebar/SidebarFooterBar.vue", "<InstallAppButton"],
  ["client/vite.config.ts", "cacheName: 'pdf-engine'"],
];

let failed = false;
for (const [file, needle] of SEAMS) {
  const text = readFileSync(join(root, file), "utf8");
  if (!text.includes(needle)) {
    console.error(`MISSING SEAM  ${file}: expected "${needle}"`);
    failed = true;
  }
}
if (!failed) console.log(`All ${SEAMS.length} fork seams present.`);

try {
  execFileSync(process.execPath, [join(root, "scripts/cloud/gen-heroku-dockerfile.mjs"), "--check"], { stdio: "inherit" });
} catch {
  failed = true;
}

// server/src/scripts/cloud/schema-migrations.ts mirrors upstream's migrate.ts for a non-public schema.
// A new step upstream has to be looked at there too.
const KNOWN_MIGRATE_STEPS = [
  "withSignupInvitesCarryover",
  "installPostgresExtensions",
  "readMigrationFiles",
  "dropUnreleasedMigrationRows",
  "reconcileMigrationLedgerTimestamps",
  "prepareLegacySeriesIndexColumns",
  "migrate",
];
const migrateText = readFileSync(join(src, "scripts/migrate.ts"), "utf8");
const body = migrateText.slice(migrateText.indexOf("async function runMigrations"));
const steps = [...body.matchAll(/(?:await |= )(\w+)\(/g)]
  .map((m) => m[1])
  .filter((name) => !["Pool", "resolveMigrationsFolder", "drizzle"].includes(name));
const newSteps = steps.filter((name) => !KNOWN_MIGRATE_STEPS.includes(name));
if (newSteps.length > 0) {
  console.error(`NEW UPSTREAM MIGRATE STEP  ${newSteps.join(", ")}: check runUpstreamMigrationsInSchema in schema-migrations.ts`);
  failed = true;
}

const rulesText = readFileSync(join(src, "modules/cloud-storage/hydration-routes.ts"), "utf8");
const covered = new Set([...rulesText.matchAll(/'((?:GET|POST|PUT|PATCH|DELETE) [^']+)'/g)].map((m) => m[1]));

// Routes already checked: they stream through sendFileResponse or only touch the database.
// Regenerate after a review with: node scripts/cloud/audit-fs-coupling.mjs --write-baseline
const baselinePath = join(root, "scripts/cloud/reviewed-routes.txt");
const REVIEWED = new Set(
  readFileSync(baselinePath, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#")),
);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith(".controller.ts")) out.push(full);
  }
  return out;
}

const unreviewed = [];
const allUncovered = [];
for (const file of walk(join(src, "modules"))) {
  if (file.includes("/cloud-storage/")) continue;
  const text = readFileSync(file, "utf8");
  const prefix = /@Controller\(\s*'([^']*)'/.exec(text)?.[1] ?? "";
  const usesDisk = /createReadStream|readFile|sendFile|absolutePath|\.path\b/.test(text) || /Service\b/.test(text);
  if (!usesDisk) continue;
  for (const match of text.matchAll(/@(Get|Post|Put|Patch|Delete)\(\s*'([^']*)'/g)) {
    const route = `${match[1].toUpperCase()} /${[prefix, match[2]].filter(Boolean).join("/")}`;
    if (!/:(fileId|bookFileId|bookId)\b|books\/:id\b|^[A-Z]+ \/books\/:id/.test(route)) continue;
    if (covered.has(route)) continue;
    allUncovered.push(route);
    if (!REVIEWED.has(route)) unreviewed.push(`${route}  (${relative(root, file)})`);
  }
}

if (process.argv.includes("--write-baseline")) {
  const header = "# Routes with a book or file id that do not read book files from disk. See audit-fs-coupling.mjs.\n";
  writeFileSync(baselinePath, header + [...new Set(allUncovered)].sort().join("\n") + "\n");
  console.log(`Wrote ${allUncovered.length} reviewed routes to ${relative(root, baselinePath)}`);
} else if (unreviewed.length > 0) {
  console.log(`\n${unreviewed.length} new routes take a book or file id and are not reviewed yet.`);
  console.log("Add the ones that open the file on disk to hydration-routes.ts, then rerun with --write-baseline:");
  for (const line of unreviewed.sort()) console.log(`  ${line}`);
} else {
  console.log("No new routes to review.");
}

process.exit(failed ? 1 : 0);
