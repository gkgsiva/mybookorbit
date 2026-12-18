# Create from Hardcover

A fork-only feature. It builds a library from a Hardcover account the way the Library app (gkgsiva/library) organizes books, and lets you match each book to a file in the S3 bucket later.

## Using it

1. Open **Create library** and press **Create from Hardcover** in the header.
2. Enter a name and your Hardcover API key (hardcover.app, Settings, API access). Choose which books to bring in and the bucket folder whose files you will match.
3. BookOrbit creates the library and syncs it in the background. The page that opens shows the progress.

What the sync makes:

- **One book per Hardcover book**, with its title, authors, series and number, year, page count, description and Hardcover ID. Until it is matched, the book has no file and shows as **Missing**.
- **A collection for each list, shelf and series**, in Hardcover's order. Collection names take the Hardcover name. If you already have a collection with that name, the new one gets a suffix such as "(Hardcover)".
- **BookOrbit series** for every Hardcover series, with the total number of books, so the Series pages show the gaps.

The books it brings in, by default the same as the Library app: every list, Want to read, followed series and the series of books you are reading or have read. "All other shelves" adds Read, Currently reading, Paused and Did not finish. Change these under **Settings** on the Hardcover page.

Nothing is ever written to Hardcover. Reading progress sync is a separate upstream feature (Settings, Hardcover).

## Has file and To download

In the library view, books of a Hardcover library that have no file yet show a **To download** badge instead of the MISSING warning. The **All / Has file / To download** switch next to the filter shows one kind or the other; it sets the File Availability rule of the filter, so other filter rules stay.

## Matching books to bucket files

Open the library and press **Hardcover** in its header, or go to `/hardcover-library/<id>`.

- Each unmatched book lists the bucket files that fit it best, scored 0 to 100 (100 is a file named after the title and author with nothing else). Press **Match** to link one.
- When the Library app shares BookOrbit's database, the file it filed under the same Hardcover book comes first, marked **Best match**. BookOrbit only reads the Library app's `downloads` table (S3 files, not set aside for a converted copy; its default file, else an EPUB) and never writes to it.
- **Choose file** opens a browser of the whole bucket, starting at the library's bucket folder, or searches that folder by name.
- **Match all clear matches** links every book the Library app has a file for, then every book whose best file scores 90 or more and clearly beats any other file. A file is never given to two books. Among formats of the same file, EPUB wins over PDF.

A match downloads the file once, adds it to the book through the normal upload pipeline and links the new file row to the object where it is. The bucket file is never copied, moved, changed or deleted. Matching needs cloud storage (`STORAGE_DRIVER`).

When the file already belongs to another book in the same library (for example one a folder collection created), the match moves it to the Hardcover book and removes the other book once it has no file left. When it belongs to a book in a different library, the match fails and names that book and library.

Deleting a library frees its bucket files for matching right away, and removes the empty collections a Hardcover sync made for it. Leftovers from libraries deleted before this are cleaned up when the server starts.

## Unmatching and changing a file

The **Matched** tab lists books that have a file, with the bucket file each is linked to.

- **Unmatch** takes the bucket file off the book. The book waits for a file again and the file stays in the bucket, free to match to any book. Files you uploaded to the book yourself are kept, and then the book keeps its place as matched.
- **Change file** searches the bucket and links the file you pick in place of the current one. The new file is added first, so a failed change leaves the old file in place.

## Collection from a bucket folder

**Collection from folder** in the page header makes a new collection, or adds to one of yours, from files you tick in a bucket folder (its subfolders included, up to 2,000 files). In the order of the folder:

- a file already linked to a book brings that book;
- a file that clearly is one of this library's Hardcover books without a file (the same rule as Match all clear matches) is matched to it;
- any other file becomes a new book in this library, with its metadata read from the file.

It runs in the background like a sync, and the page shows its progress.

## Automatic sync and bucket checks

Both are on for a new library and can be turned off under **Settings** on the Hardcover page.

- **Sync from Hardcover once a day.** A background check every 15 minutes starts a sync for any library last synced a day ago or more.
- **Match new bucket files.** After every sync, and every 6 hours in between, the bucket folder is listed again and books still waiting for a file get any new file that clearly fits (the same rule as Match all clear matches). The Settings panel shows when the bucket was last checked and how many books that queued.

On an Eco dyno the app sleeps when nobody uses it, so these run while it is awake and catch up a couple of minutes after it wakes.

## Series and Next to read

- **Series** lists every series of the library with one chip per book: filled when the book has a file, dashed when it is missing, with a tick when you marked it read on Hardcover. Tick **Only series with missing books** to see the gaps.
- **Next to read** lists the books you are reading on Hardcover, then for each series you have read a book of the next book you have not finished, then your Want to read shelf. Books with a file come first in each group.

Reading statuses are read from Hardcover on every sync.

## Series gaps: filling missing volumes of your BookOrbit series

The **Series gaps** tab lists the BookOrbit series (the Series view) of the library's books, each linked to its Hardcover series. A series whose missing volumes are filled becomes one more series of the sync: each missing volume is added as a book without a file (To download, Get from IRC, Choose file), and the series gets its own collection in Hardcover order, like followed series.

- **Automatic** (default): a series is linked when one of its books is a Hardcover book in a series of the same name, and it is filled when that Hardcover series has at most 60 books.
- **Fill gaps**: for any other series, press Fill gaps, check the Hardcover series found by name (book count and author are shown) and pick it. The series is then filled whatever its length (up to 300 books).
- **Fill** fills a linked series that Automatic leaves alone (a longer one). **Show only** links it but adds nothing. **Ignore** adds nothing and also drops a followed Hardcover series of that name from the library: its books without a file are removed at the sync; books with a file stay.
- **Unlink** forgets a series you picked; the link is then worked out from the books again.

Changes start a sync. New series and new books in a series show up at the next sync. A volume is not added again when a library book outside the Hardcover series already sits at that position. Nothing is written to Hardcover. The gap count on the upstream Series page is not changed by these settings.

## Ratings, genres and moods

Each book gets its Hardcover average rating (as a community rating), its top genres as genres and its moods as tags, so smart scopes and filters can use them. A sync writes a book's details again whenever they changed on Hardcover.

## Reading status back to Hardcover

**Settings, Send reading status and progress to Hardcover** turns on BookOrbit's own Hardcover sync for this library: starting, finishing, progress and ratings of its books are sent to Hardcover. If Hardcover was not connected in **Settings, Hardcover** yet, it connects with this library's key and leaves your other libraries out. Turning it off here only leaves this library out.

## Download from IRC

A book in **Not matched** has a **Get from IRC** button, ported from the Library app. It searches the IRC book channel for the author and title (you can change the words), and lists the results that look like this book, best first, with the reasons and warnings (format, size, a sample or box set, a bot that is not online). **Download** asks the bot for that file, receives it over DCC, unpacks a zip holding one book, and adds it to the book as BookOrbit's own file (stored in S3 under BookOrbit's prefix, like an upload). The book then moves to **Matched**.

When a search finds nothing it tries the surname with the title, then the title alone. Searches are spaced out so the search bot does not ignore us, and one job runs at a time over one connection, which closes after 5 idle minutes. Jobs live in memory: a restart forgets them, and you search again.

Unmatch does not delete a downloaded file, because it is not a bucket file; delete it from the book page if you want it gone.

Settings (environment variables, all optional):

| Variable                                                                                             | Default                                         |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `IRC_ENABLED`                                                                                        | on (`false` hides the button)                   |
| `IRC_HOST`, `IRC_PORT`, `IRC_TLS`                                                                    | `irc.irchighway.net`, 6667 (6697 with TLS), off |
| `IRC_NICK`, `IRC_PASSWORD`                                                                           | `bookorbit` and 4 random digits, none           |
| `IRC_CHANNEL`, `IRC_SEARCH_CMD`                                                                      | `#ebooks`, `@search`                            |
| `IRC_PREFERRED_FORMATS`                                                                              | `epub, azw3, mobi, pdf`                         |
| `IRC_BLOCKED_BOTS`                                                                                   | none                                            |
| `IRC_SEARCH_GAP`, `IRC_SEARCH_TIMEOUT`, `IRC_DOWNLOAD_TIMEOUT`, `IRC_QUEUE_WAIT`, `IRC_IDLE_TIMEOUT` | 12, 120, 600, 1800, 300 seconds                 |
| `IRC_DOWNLOAD_DIR`                                                                                   | a folder in the system temp folder              |

## Search MyAnonamouse in scurry

When `SCURRY_URL` is set (for example `https://scurry.example.net` or `http://192.168.1.20:3000`), each book in **Not matched** gets an **Open in scurry** button. It opens [scurry](https://github.com/masonfox/scurry) in a new tab with the author and title already searched (`?q=author title`). If scurry asks you to log in, it keeps the search and returns to it.

Pick a result in scurry and it goes to qBittorrent as usual. Copy the finished file into the library's bucket folder (with rsync, for example) and **Match new bucket files** links it when the file name clearly fits the book; otherwise press **Match** on the book.

Only your browser opens the link: BookOrbit never calls scurry, so scurry can stay on your home network or behind Tailscale. Keep it off the public internet, because scurry's `/api` routes do not ask for its password. Without `SCURRY_URL` the button is hidden.

## Sync again

**Sync from Hardcover** brings in new books and refreshes every collection. A book without a file that left all your Hardcover lists, shelves and series is removed. A book with a file always stays. A list that was deleted on Hardcover takes its collection with it.

Syncs and matches run in the background, one of each per library at a time. If the dyno restarts, start them again: both skip the work that is already done.

## Where it lives

- Server: `server/src/modules/hardcover-library/`. Bucket access goes through `CloudBucketLinkService` in the cloud storage module.
- Tables (fork migrations, `server/src/db/cloud-schema/hardcover-library.ts`): `hcl_libraries` (account, API key, bucket folder, options), `hcl_shelves` and `hcl_shelf_books` (lists, shelves, series and their books in order), `hcl_books` (which BookOrbit book stands for which Hardcover book), `hcl_series_links` (each BookOrbit series' Hardcover series and its Series gaps mode).
- IRC: `server/src/modules/irc-download/` (connection, DCC, results and ranking), used through `HardcoverLibraryIrcService`.
- Client: `client/src/features/hardcover-library/`.
- Upstream seams are listed in `docs/UPSTREAM_SYNC.md`.
