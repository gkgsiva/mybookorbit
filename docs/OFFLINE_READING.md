# Install the app and read offline

BookOrbit can be installed from the browser, and books can be kept on the device so the web reader opens them without a connection. Both work together or alone.

## Install

- Press the install icon at the bottom of the sidebar, or **Install app** on the Offline library page. It shows only when the browser offers installation (Chrome, Edge and similar, over HTTPS).
- On iPhone and iPad the button shows the steps: open the Share menu, choose **Add to Home Screen**, then sign in inside the new app. The app has its own storage there, so keep books from inside it.
- The button is gone once you are in the installed app.

## Keep books offline

- On a book's page, press the cloud button next to Download. The file, its cover and your reading position are saved on this device. Press it again to remove the copy.
- On a series or collection page (custom, author or series), press **Keep offline** to save every book in it. Books already kept are skipped. The rest download one at a time with a progress bar and a Stop button, and saving goes on if you leave the page while the app stays open. A book that fails is listed and the rest carry on; running out of space stops the run. The same panel removes every kept book of that series or collection.
- Books that are only metadata have no file to keep. The panel counts them separately; press **Keep offline** again after adding their files.
- Kept books have a cloud with a check mark on their cover and in list view. Books folded into one series cover show it once you open the series.
- Kept books are listed at **Offline library** (`/offline`, at the bottom of the sidebar), under **On this device**.
- Positions made offline are sent when the connection is back, or with **Sync now** on the Offline library page. Each carries the time it was made, so a later position from another device wins. A position of a book the server no longer has is dropped.

## Browse without a connection

The app copies your collections, the list of books in each and their covers to the device. Book files are not part of this copy: only books you keep can be read.

- Open **Offline library**, then **Collections**. Every book in a collection is listed with **On this device** or **Not on this device**, and kept books have a **Read** button there and on the book's own page. A switch shows only the kept ones.
- With no network, the start page, a library, the collections page, a collection and a book's page open their offline version by themselves. When the server is only restarting or slow, the "Waiting for the server" screen stays and offers the offline library.
- The copy is made in the installed app, or in a browser with at least one kept book. It is refreshed when it is over an hour old and the app is open, and a collection you visit is refreshed after five minutes. **Update** under Collections does it at once. In any other browser, opening Collections once makes the first copy.
- Up to 5,000 books per collection and 3,000 covers are copied. Books in no collection show only if they are kept.

## Several people on one device

Each user sees only the books they kept and the collections they can open, and positions are sent only for the user who made them. A file kept by two users is stored once. While the server is out of reach the app shows the books of the last user who signed in; signing out hides them until that user signs in again. The files stay in the browser's storage and are not encrypted, so remove them on a device you share.

Books kept with the version on `main`, which had one list per device, go to the first user who signs in after the update.

## Limits

- EPUB, MOBI, AZW3, FB2 and PDF. Comics, DjVu and audiobooks are not covered, because the server sends them page by page or track by track.
- Only the reading position is saved offline, not bookmarks, highlights or notes. Server features such as server voices, dictionary and translation need a connection.
- The copies live in the browser's storage for this site (IndexedDB). Clearing site data removes them. The app asks the browser to protect them, which most browsers grant to installed apps.
- A kept copy does not change when the file on the server does. Remove it and keep it again.

## Where it lives

- `client/src/features/offline-reading/`: device store (`lib/offline-db.ts`), its user (`lib/offline-owner.ts`), kept books (`lib/offline-books.ts`), series and collection batches (`lib/offline-batch.ts`), positions and sync (`lib/offline-progress.ts`), the copy of the collections (`lib/library-cache.ts`, filled by `lib/library-sync.ts`), pages that open without the server (`lib/offline-route.ts`).
- `client/src/features/pwa/`: the install button.
- Edits to upstream files are listed in [UPSTREAM_SYNC.md](../UPSTREAM_SYNC.md).
