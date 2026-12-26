# Getting files for books

Three ways to give a book a file without uploading it from your device. Each works for a book with only metadata and for one that already has files. They need the **Manage libraries** and **Upload** permissions, because the bucket can hold other apps' files and IRC is used from the server.

## Files already in the bucket

Needs `STORAGE_DRIVER=s3`.

- **One book:** open the book, then **Files**, then **Choose from bucket**. It suggests the files whose names fit the title and author. You can also search the bucket or browse its folders.
- **A whole library:** open the library, then **Match files from the bucket**. The page lists the books without a file. **Match all clear matches** takes a file only when its name scores 90 or more and no other file comes within 5 points. The same file in another format or in a second folder does not count as another file; EPUB is preferred. A file is never given to two books.

The file is copied into the book's own folder under `S3_BASE_FOLDER`. The original is only read: it is never changed, moved or deleted. BookOrbit's own folder is left out of the lists.

Copies run one at a time per library and continue when you leave the page. A restart drops the ones still waiting; press the button again to continue with the books that have no file yet.

The list of files is kept for 10 minutes and holds up to 50,000 book files. **Match all clear matches** always reads it again.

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
