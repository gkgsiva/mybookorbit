# Install the app and read offline

BookOrbit can be installed from the browser, and books can be kept on the device so the web reader opens them without a connection. Both work together or alone.

## Install

- Press the install icon at the bottom of the sidebar, or **Install app** on the Offline books page. It shows only when the browser offers installation (Chrome, Edge and similar, over HTTPS).
- On iPhone and iPad the button shows the steps: open the Share menu, choose **Add to Home Screen**, then sign in inside the new app. The app has its own storage there, so keep books from inside it.
- The button is gone once you are in the installed app.

## Keep books offline

- On a book's page, press the cloud button next to Download. The file, its cover and your reading position are saved on this device. Press it again to remove the copy.
- On a series or collection page (custom, author or series), press **Keep offline** to save every book in it. Books already kept are skipped. The rest download one at a time with a progress bar and a Stop button, and saving goes on if you leave the page while the app stays open. A book that fails is listed and the rest carry on; running out of space stops the run. The same panel removes every kept book of that series or collection.
- Books that are only metadata have no file to keep. The panel counts them separately; press **Keep offline** again after adding their files.
- Kept books are listed at **Offline books** (`/offline`, at the bottom of the sidebar). When the app starts without a connection, the "Waiting for the server" screen offers them.
- Positions made offline are sent when the connection is back, or with **Sync now** on the Offline books page. Each carries the time it was made, so a later position from another device wins. A position of a book the server no longer has is dropped.

## Several people on one device

Each user sees only the books they kept, and positions are sent only for the user who made them. A file kept by two users is stored once. While the server is out of reach the app shows the books of the last user who signed in; signing out hides them until that user signs in again. The files stay in the browser's storage and are not encrypted, so remove them on a device you share.

Books kept with the version on `main`, which had one list per device, go to the first user who signs in after the update.

## Limits

- EPUB, MOBI, AZW3, FB2 and PDF. Comics, DjVu and audiobooks are not covered, because the server sends them page by page or track by track.
- Only the reading position is saved offline, not bookmarks, highlights or notes. Server features such as server voices, dictionary and translation need a connection.
- The copies live in the browser's storage for this site (IndexedDB). Clearing site data removes them. The app asks the browser to protect them, which most browsers grant to installed apps.
- A kept copy does not change when the file on the server does. Remove it and keep it again.

## Where it lives

- `client/src/features/offline-reading/`: device store (`lib/offline-db.ts`), its user (`lib/offline-owner.ts`), kept books (`lib/offline-books.ts`), series and collection batches (`lib/offline-batch.ts`), positions and sync (`lib/offline-progress.ts`), pages that open without the server (`lib/offline-route.ts`).
- `client/src/features/pwa/`: the install button.
- Edits to upstream files are listed in [UPSTREAM_SYNC.md](../UPSTREAM_SYNC.md).
