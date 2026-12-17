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

## Matching books to bucket files

Open the library and press **Hardcover** in its header, or go to `/hardcover-library/<id>`.

- Each unmatched book lists the bucket files that fit it best, scored 0 to 100 (100 is a file named after the title and author with nothing else). Press **Match** to link one.
- **Choose file** searches the bucket folder by name.
- **Match all clear matches** links every book whose best file scores 90 or more and clearly beats any other file. A file is never given to two books. Among formats of the same file, EPUB wins over PDF.

A match downloads the file once, adds it to the book through the normal upload pipeline and links the new file row to the object where it is. The bucket file is never copied, moved, changed or deleted. Matching needs cloud storage (`STORAGE_DRIVER`).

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

## Sync again

**Sync from Hardcover** brings in new books and refreshes every collection. A book without a file that left all your Hardcover lists, shelves and series is removed. A book with a file always stays. A list that was deleted on Hardcover takes its collection with it.

Syncs and matches run in the background, one of each per library at a time. If the dyno restarts, start them again: both skip the work that is already done.

## Where it lives

- Server: `server/src/modules/hardcover-library/`. Bucket access goes through `CloudBucketLinkService` in the cloud storage module.
- Tables (fork migrations, `server/src/db/cloud-schema/hardcover-library.ts`): `hcl_libraries` (account, API key, bucket folder, options), `hcl_shelves` and `hcl_shelf_books` (lists, shelves, series and their books in order), `hcl_books` (which BookOrbit book stands for which Hardcover book).
- Client: `client/src/features/hardcover-library/`.
- Upstream seams are listed in `docs/UPSTREAM_SYNC.md`.
