# Create from Hardcover

A fork-only feature. It builds a library that mirrors a Hardcover account: the books on your lists, shelves and followed series, organized the way Hardcover shows them. You match each book to a file in the S3 bucket later, or download it.

## Using it

1. Open **Create library** and press **Create from Hardcover** in the header.
2. Enter a name and your Hardcover API key (hardcover.app, Settings, API access). Choose which books to bring in and the bucket folder whose files you will match.
3. BookOrbit creates the library and syncs it in the background. The page that opens shows the progress.

What the sync makes:

- **One book per Hardcover book on your lists, shelves and followed series**, with its title, authors, series and number, year, page count, description and Hardcover ID. Until it has a file, the book shows as **To download**.
- **A collection for each list and shelf**, in Hardcover's order. Collection names take the Hardcover name. If you already have a collection with that name, the new one gets a suffix such as "(Hardcover)".
- **Series exactly as Hardcover has them.** A book's series are its Hardcover series (an omnibus is not counted as a volume), and a series another metadata source added is dropped. No series length is stored, and each sync clears any length left on a series whose books are all in Hardcover libraries, so the Series pages do not show volumes that are not in the library as gaps.

- **A collection for each series you follow** (Followed series, on by default), with every numbered book of the series in series order. Volumes you do not have yet are added as To download books. Unfollow a series on Hardcover and its collection, and its books without a file that are on no list or shelf, go at the next sync.

A followed series keeps the language most of its books are in, so a translation listed at the same number is not added. Every book linked to Hardcover takes its details and series from Hardcover at each sync, including books on none of your lists or shelves (such as ones matched to a bucket file earlier). Details are written again only when Hardcover's data for the book changes, and a field you locked on the book (Edit Metadata) is never overwritten, so lock a field to keep a value from another provider. Books without a file that are on no list or shelf are removed at the next sync. Books with a file always stay.

The books it brings in: every list and Want to read. "All other shelves" adds Read, Currently reading, Paused and Did not finish. Change these, and Followed series, under **Settings** on the Hardcover page.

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

## Next to read

**Next to read** lists the books you are reading on Hardcover, then for each series you have read a book of the next book of the library in that series you have not finished, then your Want to read shelf. Books with a file come first in each group.

Reading statuses are read from Hardcover on every sync.

## Ratings, genres and moods

Each book gets its Hardcover average rating (as a community rating), its top genres as genres and its moods as tags, so smart scopes and filters can use them. A sync writes a book's details again whenever they changed on Hardcover.

## Reading status back to Hardcover

**Settings, Send reading status and progress to Hardcover** turns on BookOrbit's own Hardcover sync for this library: starting, finishing, progress and ratings of its books are sent to Hardcover. If Hardcover was not connected in **Settings, Hardcover** yet, it connects with this library's key and leaves your other libraries out. Turning it off here only leaves this library out.

## Getting a book without a file

A book without a file shows a **To download** panel at the top of its page, with **Get from IRC**, **Open in scurry** and **Match a bucket file** (which opens the Hardcover page). The same buttons are on each book in **Not matched**. When a button is missing because of a config var, the panel and the Not matched tab say which one: `SCURRY_URL` for scurry, `IRC_ENABLED` for IRC.

## Download from IRC

A book without a file has a **Get from IRC** button, ported from the Library app. It searches the IRC book channel for the author and title (you can change the words), and lists the results that look like this book, best first, with the reasons and warnings (format, size, a sample or box set, a bot that is not online). **Download** asks the bot for that file, receives it over DCC, unpacks a zip holding one book, and adds it to the book as BookOrbit's own file (stored in S3 under BookOrbit's prefix, like an upload). The book then moves to **Matched**.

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

When `SCURRY_URL` is set (for example `https://scurry.example.net` or `http://192.168.1.20:3000`), each book without a file gets an **Open in scurry** button (on its page and in **Not matched**). It opens [scurry](https://github.com/masonfox/scurry) in a new tab with the author and title already searched (`?q=author title`). If scurry asks you to log in, it keeps the search and returns to it.

Pick a result in scurry and it goes to qBittorrent as usual. Copy the finished file into the library's bucket folder (with rsync, for example) and **Match new bucket files** links it when the file name clearly fits the book; otherwise press **Match** on the book.

Only your browser opens the link: BookOrbit never calls scurry, so scurry can stay on your home network or behind Tailscale. Keep it off the public internet, because scurry's `/api` routes do not ask for its password. Without `SCURRY_URL` the button is hidden and a note says the config var is missing. On Heroku, set it under Settings, Config Vars (or `heroku config:set SCURRY_URL=...`).

## Sync again

**Sync from Hardcover** brings in new books and refreshes every collection. A book without a file that left all your Hardcover lists and shelves is removed. A book with a file always stays. A list that was deleted on Hardcover takes its collection with it.

Syncs and matches run in the background, one of each per library at a time. If the dyno restarts, start them again: both skip the work that is already done.

## Where it lives

- Server: `server/src/modules/hardcover-library/`. Bucket access goes through `CloudBucketLinkService` in the cloud storage module.
- Tables (fork migrations, `server/src/db/cloud-schema/hardcover-library.ts`): `hcl_libraries` (account, API key, bucket folder, options), `hcl_shelves` and `hcl_shelf_books` (lists, shelves and followed series and their books in order), `hcl_books` (which BookOrbit book stands for which Hardcover book). `hcl_series_links` is left from the removed Series gaps feature and is no longer read.
- IRC: `server/src/modules/irc-download/` (connection, DCC, results and ranking), used through `HardcoverLibraryIrcService`.
- Client: `client/src/features/hardcover-library/`.
- Upstream seams are listed in `docs/UPSTREAM_SYNC.md`.
