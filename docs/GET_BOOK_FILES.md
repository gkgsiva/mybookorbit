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

## Your own server

**Choose from server** on a book's **Files** tab shows the book files in your home folder, and all folders in it, on a server of yours. Pick one and BookOrbit copies it into the book's folder in S3. It suggests files that fit the title and author, and you can search or browse the folders. The button shows once the config vars below are set.

On the server runs [rclone](https://rclone.org/commands/rclone_serve_s3/), which offers the folder read-only and hands out nothing but book files. BookOrbit cannot change, move or delete anything there. BookOrbit asks the server only when somebody opens the picker or picks a file.

### Set up the server

These steps use the server's external IP address, here `203.0.113.10`. No domain name is needed.

1. **Keep the address the same.** An address that Google Cloud gave by default can change when the VM is stopped and started. In the Google Cloud console, open **VPC network**, then **IP addresses**, and [reserve it as a static address](https://docs.cloud.google.com/compute/docs/ip-addresses/configure-static-external-ip-address). If the address changes later, repeat steps 2, 4 and 5.
2. On the server, make a folder with a key and a certificate for the address. Use your own IP address in the first line:

   ```sh
   SERVER_IP=203.0.113.10
   mkdir -p book-server/certs && cd book-server
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 \
     -subj "/CN=book-server" -addext "subjectAltName=IP:$SERVER_IP" \
     -keyout certs/key.pem -out certs/cert.pem
   [ -f .env ] || printf 'BOOKS_FOLDER=%s\nBOOK_SERVER_SECRET_KEY=%s\n' "$HOME" "$(openssl rand -hex 32)" > .env
   chmod 600 .env certs/key.pem
   ```

   Run this as yourself, not as root: `BOOKS_FOLDER` in `.env` is then your home folder. To share another folder, change that line.

3. In that folder, make `docker-compose.yml`:

   ```yaml
   services:
     book-server:
       image: rclone/rclone:1.76
       restart: unless-stopped
       command:
         - serve
         - s3
         - /data
         - --read-only
         - --etag-hash=
         - --dir-cache-time=10s
         - --addr=:8443
         - --cert=/certs/cert.pem
         - --key=/certs/key.pem
         - --ignore-case
         # Hidden files and folders stay private, and of the rest only book files are handed out.
         - --filter=- .*
         - --filter=- .*/**
         - --filter=+ *.{epub,kepub,pdf,mobi,azw,azw3,fb2,cbz,cbr,cb7,djvu,mp3,m4a,m4b,ogg,opus,flac}
         - --filter=- *
       environment:
         RCLONE_AUTH_KEY: '"bookorbit,${BOOK_SERVER_SECRET_KEY}"'
       ports:
         - "8443:8443"
       volumes:
         - ./certs:/certs:ro
         - ${BOOKS_FOLDER}:/data/books:ro
   ```

4. Run `docker compose up -d --force-recreate`, and let port 8443 in through the firewall. In the Google Cloud console that is **VPC network**, **Firewall**, **Create firewall rule** with source `0.0.0.0/0` and TCP port `8443`. Heroku has no fixed address, so the rule cannot allow only BookOrbit.
5. On Heroku, open the app's **Settings**, then **Config Vars**, and add these four:

   | Variable                 | Value                                   |
   | ------------------------ | --------------------------------------- |
   | `BOOK_SERVER_URL`        | `https://203.0.113.10:8443`             |
   | `BOOK_SERVER_ACCESS_KEY` | `bookorbit`                             |
   | `BOOK_SERVER_SECRET_KEY` | The value in `.env`, after the `=`      |
   | `BOOK_SERVER_CERT`       | What `base64 -w0 certs/cert.pem` prints |

**What protects the files:** the connection is encrypted, BookOrbit accepts only the certificate in `BOOK_SERVER_CERT`, and nobody gets a file without the secret key. A browser warns about the certificate when you open the address, and then shows "access denied". Both are as they should be. Never share `.env` or `certs/key.pem`.

**What a home folder gives away:** the filter in step 3 works on the server itself, so even someone with the secret key cannot fetch `.ssh`, `.env`, other hidden files, app settings or documents that are not books. They could fetch every PDF and audio file, private ones too, and see the names of the folders. Keep such files out of `BOOKS_FOLDER`, or add a line like `- --filter=- /books/Private/**` above the other filters.

**Without HTTPS:** leave out `--cert`, `--key` and `BOOK_SERVER_CERT`, and use `http://` in `BOOK_SERVER_URL`. It works, and the secret key itself is never sent. But anyone along the way can see the file names and copy the books. Prefer the steps above.

**With a domain name:** put a web server with its own certificate in front, such as Caddy, pass the domain on to `book-server` with the `Host` header unchanged, and leave out `BOOK_SERVER_CERT`.

### Good to know

- **Unfinished files:** have your download program give unfinished files another ending, or share a folder that holds only finished ones. In qBittorrent that is **Append .!qB extension to incomplete files**. Otherwise a half-finished book can be picked.
- **Only book files** are listed, but folders without books show too.
- **Shortcuts** (symbolic links) are not followed. To add a folder from elsewhere on the server, make an empty folder `disk` in your home folder and add `- /mnt/disk/books:/data/books/disk:ro` under `volumes`.
- **The original stays** where it is, under its own name.
- **A new file** shows when you browse within about 10 seconds, and in the search and suggestions within about a minute.
- One file at a time is added to a book, so an audiobook in many tracks is better uploaded in another way.
- The book has to be in BookOrbit first. **Create books from the bucket** and the nightly check do not look on the server.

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

## MyAnonamouse

**Get from MyAnonamouse** searches MyAnonamouse for the author and title, hands the torrent you pick to your qBittorrent, copies the finished ebook to S3 and adds it to the book. You can leave the page meanwhile. Needs `STORAGE_DRIVER=s3` and a small helper container next to qBittorrent.

BookOrbit and the helper leave each other files in `<S3_BASE_FOLDER>/downloads/` and never connect directly. So no port has to be opened for the helper, it does not keep an Eco dyno awake, and your MyAnonamouse session and qBittorrent password stay on your own server.

It is **off** until you turn it on in step 5. While it is off, the button is hidden, the server refuses these requests, and BookOrbit asks nothing of the helper. You are told when a download ends: see [New-book alerts](NEW_BOOK_ALERTS.md). The helper calls MyAnonamouse only when BookOrbit asks, unless you set `MAM_DYNAMIC_IP`. Turn the switch off again at any time: torrents already in qBittorrent continue, and files that finish meanwhile are added after you turn it back on.

### Set up the helper

1. On MyAnonamouse, open Preferences, then Security, and create a session for the helper: enter the public IP address of the server it runs on. Use a session of its own, not the one scurry or another tool has, because MyAnonamouse replaces the cookie of a session now and then. Copy the long value.
2. In AWS, create an access key for the helper that can only reach the shared folder:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": "s3:ListBucket",
         "Resource": "arn:aws:s3:::your-bucket",
         "Condition": { "StringLike": { "s3:prefix": "siva/data/downloads/*" } }
       },
       {
         "Effect": "Allow",
         "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::your-bucket/siva/data/downloads/*"
       }
     ]
   }
   ```

3. Add the helper to the Compose file that runs qBittorrent, and the values to the `.env` file beside it:

   ```yaml
   services:
     bookorbit-helper:
       build: https://github.com/gkgsiva/mybookorbit.git#main-new:workers/mam-helper
       restart: unless-stopped
       environment:
         MAM_ID: ${MAM_ID}
         QBITTORRENT_URL: http://qbittorrent:8080 # service name and Web UI port
         QBITTORRENT_USERNAME: ${QBITTORRENT_USERNAME}
         QBITTORRENT_PASSWORD: ${QBITTORRENT_PASSWORD}
         S3_BUCKET_NAME: your-bucket
         AWS_REGION: eu-west-1
         AWS_ACCESS_KEY_ID: ${HELPER_AWS_ACCESS_KEY_ID}
         AWS_SECRET_ACCESS_KEY: ${HELPER_AWS_SECRET_ACCESS_KEY}
         BOOKORBIT_URL: https://library.example.com
       volumes:
         - /path/on/the/server/downloads:/downloads:ro # the same line as qBittorrent has, plus :ro
         - bookorbit-helper:/data

   volumes:
     bookorbit-helper:
   ```

4. Run `docker compose up -d --build bookorbit-helper`, then `docker compose logs bookorbit-helper`. It should say `waiting for requests from BookOrbit`.
5. In BookOrbit, open **Settings**, then **Requests**, and turn on **Get books from MyAnonamouse**. It needs the permission to manage app settings and takes effect at once.

To update the helper later, run `docker compose build --no-cache bookorbit-helper` and `docker compose up -d bookorbit-helper`.

| Helper variable        | Default     | Meaning                                                                                                                                                                         |
| ---------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `S3_BASE_FOLDER`       | `siva/data` | Must be the same as on BookOrbit                                                                                                                                                |
| `S3_ENDPOINT`          | AWS         | For S3-compatible stores                                                                                                                                                        |
| `QBITTORRENT_CATEGORY` | `books`     | Category of the torrents it adds; they also get the tag `bookorbit`                                                                                                             |
| `BOOKORBIT_URL`        | none        | Opened when a download has ended, so a sleeping dyno wakes up and deals with it. Also once a day for [new-book alerts](NEW_BOOK_ALERTS.md), unless `BOOKORBIT_DAILY_WAKE=false` |
| `POLL_SECONDS`         | `3`         | How often it looks for requests. Each look is one S3 read, about 900,000 a month                                                                                                |
| `MAM_DYNAMIC_IP`       | `false`     | Reports the server's address to MyAnonamouse at start and about every hour. Only for a session that allows it, and only without a VPN                                           |

If qBittorrent runs behind a VPN container, MyAnonamouse sees the helper at another address than qBittorrent. That works, as long as the session in `MAM_ID` is for the address the helper has. Leave `MAM_DYNAMIC_IP` off then: it would report the wrong address for qBittorrent.

### What it does

- **Results** show format, size, seeders, freeleech and VIP labels, and whether you downloaded a torrent before. Above them is your account: ratio, bonus points, wedges, and torrents still to seed.
- **Freeleech wedge:** tick the box to spend one on the torrent you download. It is off for each new search. If the wedge cannot be used, nothing is downloaded.
- **One file per download:** the ebook in the best format (EPUB first). When a torrent holds several books, the one named like your book is taken, and otherwise you choose.
- **Ebooks only.** A torrent without an ebook is refused before qBittorrent gets it. Audiobooks are not searched.
- **Seeding:** the torrent and its files stay in qBittorrent, which has to keep seeding them. **Stop waiting** does not remove them either.
- **After a restart** of either side, downloads continue. BookOrbit checks for finished files at start and every minute.
- The copy in `downloads/` is deleted once the file is in the book's folder.

Only torrents picked in BookOrbit are copied. Other downloads in qBittorrent are left alone.

## scurry

**Open in scurry** opens a search for the author and title in your own scurry, in a new tab. Set `SCURRY_URL` to its address. Only your browser opens it, so it can be an address on your home network. The button is hidden while the variable is not set.
