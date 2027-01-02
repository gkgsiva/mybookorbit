# Getting files for books

Ways to give a book a file without uploading it from your device, or to make books from files you already have. Each works for a book with only metadata and for one that already has files. They need the **Manage libraries** and **Upload** permissions, because the bucket can hold other apps' files and IRC is used from the server.

## Make books from the bucket

Needs `STORAGE_DRIVER=s3`. For files whose books are not in BookOrbit yet, such as after starting with an empty library.

Open the library, then **Create books from the bucket**. The page reads the bucket and suggests one book for each ebook in it that this library does not have.

- **Where the details come from:** EPUB, KEPUB, MOBI, AZW and AZW3 files are opened just enough to read their title, author, ISBN and (EPUB) series. Other formats, and files that say nothing, go by their name: `Author - Title`, `Author - Series 03 - Title` or Calibre's folders.
- **Clear** means that the title and author inside the file agree with its name, or that you corrected them with **Edit**. The rest is under **To check**.
- **Create all clear books** makes them in one run. It adds the file to a book that is in the library without one, takes books that already have a file off the list, and leaves books that may be in the library for you to decide.
- **Create selected** makes the ones you tick, 25 a page.
- **Other formats:** files with the same title and author are one book. Only the best format is added (EPUB first) unless you tick **Also add the other formats**.
- **Descriptions and covers:** a new book gets everything its file says, cover included. With **Look up missing descriptions and covers online** the metadata providers then fill in what is missing, under the conditions set for automatic metadata fetching. That happens after the book is made and can take a while for a large library.
- **Hide** takes a file off the list for every library. Deleting a book puts its file back on the list.

Files are copied into the book's folder one at a time per library and the originals are never changed. The run continues when you leave the page, but not when the server restarts or an Eco dyno goes to sleep: keep the page open, or press the button again to go on with the rest. Files whose details were read once are not read again unless their size changes.

Audiobooks are not suggested, because one book is often a folder of tracks. The bucket permissions below apply here too.

## Files already in the bucket

Needs `STORAGE_DRIVER=s3`.

- **One book:** open the book, then **Files**, then **Choose from bucket**. It suggests the files whose names fit the title and author. You can also search the bucket or browse its folders.
- **A whole library:** open the library, then **Match files from the bucket**. The page lists the books without a file. **Match all clear matches** takes a file only when its name scores 90 or more, no other file comes within 5 points, and the title and author inside the file agree with the book. Files that say nothing about themselves, such as PDFs, go by their whole name. So "Frank Herbert - Dune Messiah" is not added to "Dune". Books without an author are left for you. The same file in another format or in a second folder does not count as another file; EPUB is preferred. A file is never given to two books.

The file is copied into the book's own folder under `S3_BASE_FOLDER`. The original is only read: it is never changed, moved or deleted. BookOrbit's own folder is left out of the lists.

Copies run one at a time per library and continue when you leave the page. A restart drops the ones still waiting; press the button again to continue with the books that have no file yet.

The list of files is kept for 10 minutes and holds up to 50,000 book files. **Match all clear matches** always reads it again.

### Every night

Turn on **Match new files every night** on the same page, for each library that should have it. It is off until then. It does what **Match all clear matches** does, with a few more rules because nobody is watching:

- Only ebooks.
- A file that a book in the library already got is left alone. So a wrong file that you remove from a book does not come back the next night. Files you hid from the new-book suggestions are left alone too.
- A file that cannot be added is tried at most three times. After that, add it by hand.

A check is due from 3:00 by the server's clock (UTC on Heroku, unless you set `TZ`). A server that sleeps then does the check a few minutes after it wakes up, and one that restarts or falls asleep halfway goes on where it was. Files are added in the name of the person who turned it on; if they lose the permissions, the page says so and nothing is added. The page also lists the last 20 files that were added or failed.

The S3 key must be allowed to list the whole bucket and read the files outside `S3_BASE_FOLDER`. The narrow policy in [HEROKU.md](HEROKU.md) does not allow that. Add `s3:ListBucket` without the prefix condition, and `s3:GetObject` on the folders to read from.

## IRC

**Get from IRC** searches an IRC book channel for the author and title, ranks the results, and adds the one you pick to the book. Defaults are `#ebooks` on IRCHighway. Set `IRC_ENABLED=false` to turn it off.

| Variable                | Default              | Meaning                                        |
| ----------------------- | -------------------- | ---------------------------------------------- |
| `IRC_ENABLED`           | `true`               | Shows **Get from IRC**                         |
| `IRC_HOST`, `IRC_PORT`  | IRCHighway, `6667`   | Server. The port is `6697` when `IRC_TLS=true` |
| `IRC_TLS`               | `false`              | Encrypted connection                           |
| `IRC_NICK`              | `bookorbit` + number | Nickname                                       |
| `IRC_PASSWORD`          | none                 | Server password                                |
| `IRC_CHANNEL`           | `#ebooks`            | Channel                                        |
| `IRC_SEARCH_CMD`        | `@search`            | Search command of the channel                  |
| `IRC_PREFERRED_FORMATS` | `epub azw3 mobi pdf` | Best first                                     |
| `IRC_BLOCKED_BOTS`      | none                 | Bots to ignore                                 |

The timeouts (`IRC_SEARCH_TIMEOUT` and others) are in `server/src/modules/irc-download/irc-download.config.ts`.

## scurry

**Open in scurry** opens a search for the author and title in your own scurry, in a new tab. Set `SCURRY_URL` to its address. Only your browser opens it, so it can be an address on your home network. The button is hidden while the variable is not set.
