# Keep offline

Books can be kept on a device so the web reader opens them without a connection, in the browser or the installed app.

## Using it

- On a book's page, press the cloud button next to Download. The book file and its cover are saved on this device; the button turns into a filled cloud. Press it again to remove the copy.
- On a series or collection page, press **Keep offline** to save every book in it. Books already kept are skipped, the books download one at a time with a progress bar and a Stop button, and saving goes on if you leave the page while the app stays open. A book that fails is listed and the rest carry on; running out of space stops the run. The same panel removes every kept book of that series or collection, shows how much the app stores on the device, and says whether the browser has agreed to protect kept books from automatic clearing (on iPhone, adding the app to the Home Screen helps).
- The kept books are listed at **Offline books** (`/offline`, the cloud icon next to the version in the sidebar). When the app starts without a connection, the "Waiting for the server" screen offers **Read N offline books**.
- Reading positions made offline are kept on the device and sent when the connection is back (automatically, or with Sync now on the Offline books page). Each one carries the time it was made, so a position saved later on another device still wins.
- A kept book opens from the device copy even when online, which also saves data on mobile.

## What it covers

- EPUB, MOBI, AZW3, FB2 and PDF. Tested offline in Chromium with EPUB and PDF.
- Not covered: comics (CBZ, CBR, CB7), DjVu and audiobooks; these come from the server page by page or track by track.
- Offline, the reader has no server features: read aloud with server voices, dictionary and translation lookups, Story Guide, custom fonts uploaded to the server. Bookmarks, highlights and notes made offline are not saved; only the reading position is.
- The copies live in the browser's storage for this site (IndexedDB). Clearing site data removes them. The app asks the browser to keep them (persistent storage), which most browsers grant to installed apps.
- The book's own pages need the server, so open kept books from Offline books while offline.

## Where it lives

- `client/src/features/offline-reading/`: device store (`lib/offline-db.ts`), kept books (`lib/offline-books.ts`), series and collection batches (`lib/offline-batch.ts`, `composables/useOfflineBatch.ts`), positions and sync (`lib/offline-progress.ts`), offline routes (`lib/offline-route.ts`), the button, the page and the links.
- Seams in upstream files are listed in `docs/UPSTREAM_SYNC.md`.
