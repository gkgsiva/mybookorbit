# Running BookOrbit on Heroku with Amazon S3

This fork can run BookOrbit on Heroku. Heroku dynos have an ephemeral filesystem, so in cloud mode:

- **Book files** live in an S3 bucket. PostgreSQL stores each file's object key in `cloud_book_file_objects`.
- **Covers, author photos, avatars, fonts and icons** are mirrored to the same bucket under `appdata/`, in the same layout as `APP_DATA_PATH`.
- **The catalog** (books, metadata, series, collections, shelves, smart scopes, reading progress, sessions) is in Heroku Postgres, as it always is in BookOrbit. Library views and search read only from Postgres and never list the bucket.
- **Local disk is only a cache.** When a reader, a device download or a metadata read needs a file, the dyno fetches it into `/tmp`. Local writes are pushed to the bucket within about 30 seconds, and the oldest cached files are evicted once `CACHE_MAX_BYTES` is reached.

Cloud mode is turned on by `STORAGE_DRIVER=s3`. With it unset, BookOrbit behaves exactly like upstream.

## How files move

| Action                                 | What happens                                                                                                                                                                                                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Upload in the web app                  | The upload goes to `/tmp`, through BookOrbit's normal import (naming pattern, metadata, cover), then the book file and covers are pushed to S3.                                                                                                                                                                    |
| Import from the bucket inbox           | Files under `inbox/<libraryId>/` are imported when you press **Scan** on the library, or when its scheduled scan runs. Each object is downloaded to `/tmp`, imported the same way as an upload, pushed to S3, then removed from the inbox. Files whose bytes are already in the library are skipped as duplicates. |
| Read in the browser                    | EPUB, CBZ and DjVu readers fetch the file into the cache first. PDFs and audiobooks stream byte ranges from S3 through the app.                                                                                                                                                                                    |
| Download a file                        | The app answers with a redirect to a pre-signed S3 URL that lives 5 minutes (`S3_PRESIGN_TTL_SECONDS`).                                                                                                                                                                                                            |
| Kobo, OPDS, KOReader, send to e-reader | The file is fetched into the cache, then served or converted as usual.                                                                                                                                                                                                                                             |
| Delete a book                          | Upstream deletes the rows; a sweep every 6 hours deletes the S3 objects whose rows are gone.                                                                                                                                                                                                                       |

Object keys, under `S3_KEY_PREFIX` (default `bookorbit/`):

```
books/<bookId>/<bookFilePublicId>/<file name>   book files
appdata/covers/<bookId>/<medium>/...            cover, display and thumbnail images
appdata/authors/<authorId>/...                  author photos
appdata/users/<userId>/...                      avatars and personal fonts
appdata/fonts/..., appdata/icons/...            server fonts and custom icons
inbox/<libraryId>/...                           books waiting to be imported
```

## 1. Create the S3 bucket

### Already running the Library app? Reuse its bucket

If you already have an S3 bucket for the Library app, skip creating a new bucket and IAM user. Copy the Library app's S3 config vars to the BookOrbit app exactly as they are. BookOrbit reads the same names:

```sh
heroku config -s -a your-library-app | grep -E '^(S3_|AWS_|BUCKETEER_)' | tr -d "'" \
  | xargs heroku config:set S3_KEY_PREFIX=bookorbit/ -a your-app
```

- `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_REGION` work unchanged. So do `S3_ENDPOINT_URL` (only for a non-AWS store) and Bucketeer's `BUCKETEER_*` variables.
- Add `S3_KEY_PREFIX=bookorbit/`. BookOrbit keeps its own files under that folder, apart from the Library app's. It defaults to `bookorbit/` even if you leave it out, because the Library app already uses `books/` at the top of the bucket.
- The IAM permission changes in step 3 and in section 4 are only needed if you give BookOrbit a different AWS user. If BookOrbit uses the Library app's keys, they already reach that bucket.
- To use the Library app's books without copying them, see [Use books already in the bucket](#use-books-already-in-the-bucket-for-example-the-library-apps-folder).

### New bucket

1. Create a bucket in the region you will use, with **Block all public access** turned on. Turning on **Versioning** is recommended, so a deleted book can be recovered.
2. Set `S3_KEY_PREFIX` to the folder BookOrbit should use inside the bucket (default `bookorbit/`).
3. Create an IAM user for the app with this policy (replace `your-bucket`, and `bookorbit/` if you use another prefix):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::your-bucket",
      "Condition": { "StringLike": { "s3:prefix": ["bookorbit/*"] } }
    },
    {
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:AbortMultipartUpload",
        "s3:ListMultipartUploadParts"
      ],
      "Resource": "arn:aws:s3:::your-bucket/bookorbit/*"
    }
  ]
}
```

4. Add a CORS rule so browsers can follow download redirects (and so pre-signed reader URLs can be used later):

```json
[
  {
    "AllowedOrigins": ["https://your-app.herokuapp.com"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range", "Content-Type"],
    "ExposeHeaders": [
      "ETag",
      "Content-Range",
      "Accept-Ranges",
      "Content-Length"
    ],
    "MaxAgeSeconds": 3600
  }
]
```

5. Add a lifecycle rule that aborts incomplete multipart uploads after 1 day. Do not expire `inbox/`: it holds books still waiting to be imported.

Any S3-compatible store works too (Cloudflare R2, Backblaze B2, MinIO): set `S3_ENDPOINT`, and `S3_FORCE_PATH_STYLE=true` if the store needs it.

## 2. Create the Heroku app

The app runs on Heroku's container stack. Heroku's builder has no BuildKit, so `heroku.yml` builds `Dockerfile.heroku`: the same `Dockerfile` as the Docker image without its `RUN --mount` cache flags, generated by `node scripts/cloud/gen-heroku-dockerfile.mjs`. Rerun that script after every change to `Dockerfile` (the cloud audit checks it). Poppler, ffmpeg, djvulibre and kepubify are all present. `heroku.yml` defines the processes:

- `release`: runs BookOrbit's migrations, then the cloud storage migrations.
- `web`: starts the server on `$PORT`.

`heroku.yml` defaults `NODE_OPTIONS` to `--max-old-space-size=256 --max-semi-space-size=4` (a `NODE_OPTIONS` config var wins) and adds curl to the image so the release phase output shows in the dashboard. Set `JWT_SECRET` yourself. `APP_URL` defaults to the app's Heroku domain when Dyno Metadata is on (`heroku labs:enable runtime-dyno-metadata`); set it when you use your own domain.

### Deploy from the Heroku dashboard (no GitHub Actions minutes)

Heroku builds `heroku.yml` itself, so a deploy needs no GitHub Actions:

1. App, **Deploy** tab, **Deployment method**: **GitHub**. Connect your GitHub account if asked, search for the repository and press **Connect**.
2. **Manual deploy**: pick `main` and press **Deploy Branch**. Heroku builds `Dockerfile.heroku`, runs the release phase (migrations), then restarts the web dyno with the dyno type set under Resources.
3. Optional: **Enable Automatic Deploys** from `main` to deploy every merge.

The build log shows on the same page, and the release phase output under **Activity**. To see which build is running, open **About this build** (the "fork" link at the bottom of the sidebar): it shows the fork version, the BookOrbit release it is based on and the fork's changelog. With dyno metadata on (`heroku labs:enable runtime-dyno-metadata -a your-app`) it also shows the Heroku release number and, where Heroku provides it, the commit. The older GitHub Action (`.github/workflows/heroku-container-deploy.yml`) still works and does the same through the Container Registry, but it uses Actions minutes.

```sh
heroku create your-app
heroku stack:set container -a your-app
heroku addons:create heroku-postgresql:essential-0 -a your-app

heroku config:set -a your-app \
  APP_URL=https://your-app.herokuapp.com \
  JWT_SECRET="$(openssl rand -hex 32)" \
  SETUP_BOOTSTRAP_TOKEN="$(openssl rand -hex 32)" \
  DATABASE_SSL=no-verify \
  DATABASE_POOL_MAX=5 \
  STORAGE_DRIVER=s3 \
  S3_BUCKET_NAME=your-bucket \
  S3_KEY_PREFIX=bookorbit/ \
  AWS_ACCESS_KEY_ID=AKIA... \
  AWS_SECRET_ACCESS_KEY=... \
  AWS_REGION=eu-west-1 \
  NODE_OPTIONS="--max-old-space-size=256 --max-semi-space-size=4"

git push heroku main
heroku ps:scale web=1:basic -a your-app
```

Every config var is described in [`.env.heroku.example`](../.env.heroku.example). `app.json` holds the same settings for a Heroku Button or review apps.

Choosing plans:

- **Dyno:** a Basic dyno (512 MB, does not sleep) runs a library of a few thousand books. An Eco dyno (512 MB, covered by the Eco plan's shared hours) also works, but it sleeps after 30 minutes without traffic: the first request then waits for it to start and the periodic S3 sync only runs while it is awake. The deploy workflow keeps whichever type you pick under Resources, Change Dyno Type. Measured in cloud mode, the server settles at about 280 MB and peaked at about 315 MB while importing, with the `NODE_OPTIONS` above. On Heroku the start script also defaults to importing one book at a time (`INGEST_CONCURRENCY=1`) and a 1 GB local cache. Move to Standard-2X (1 GB) and `--max-old-space-size=640` if you see R14 (memory quota exceeded) in the logs, or for very large PDFs and audiobooks. Set limits with `NODE_OPTIONS`: `heroku.yml` starts node directly, so `NODE_MAX_OLD_SPACE_SIZE` from the Docker entrypoint does not apply.
- **Postgres:** Essential-0 (1 GB storage, 20 connections) is enough for about 5,000 books. Book files and covers live in S3, so the database only holds the catalog: an empty schema is about 22 MB, and each book adds roughly 10 to 20 KB of rows and indexes, which is about 100 MB at 5,000 books. Audit log, notifications and metadata cache are pruned by their retention settings. Check usage with `heroku pg:info`; Essential-1 (10 GB) is the next step if it ever gets close. `DATABASE_POOL_MAX=5` leaves room in the 20 connections for the release phase and other apps ([plan limits](https://devcenter.heroku.com/articles/postgres-essential-tier)).
- **Sharing one database with other apps:** on Heroku, BookOrbit keeps all its tables in a Postgres schema of its own, `bookorbit` (set `DATABASE_SCHEMA` to change it, or `public` to use the whole database). Other apps' tables in `public` are never read or changed. The release phase creates the schema, installs the extensions it needs (`uuid-ossp`, `pg_trgm`, `unaccent`, `vector`) in `public` if they are missing, and keeps its migration history inside the schema. Point `DATABASE_URL` at the shared database, for example by attaching the other app's Postgres add-on (`heroku addons:attach <addon-name> -a your-app`). The storage and connection limits are shared by every app on the database.
- **One web dyno.** BookOrbit runs its schedulers and live-update sockets in the web process. A second web dyno would run every scheduled job twice.

If Heroku's builder cannot build the Dockerfile, use the **Deploy to Heroku (container registry)** GitHub Action instead. It builds the image on GitHub and releases it to the app. Add the `HEROKU_API_KEY` and `HEROKU_APP_NAME` repository secrets, then start it from the Actions tab.

## 3. First run

1. Open the app. The setup page asks for the `SETUP_BOOTSTRAP_TOKEN` and creates the first admin account.
2. Create a library. For its folder, use a path under `/tmp/bookorbit/libraries/`, for example `/tmp/bookorbit/libraries/main`. The folder is only the dyno's cache location; the books themselves are in S3.
3. Check `GET /api/v1/cloud-storage/status` (admins with Manage libraries). It shows the bucket, stored files and bytes, files not yet uploaded, cache use and inbox counts.

## 4. Bring over an existing library

Run the bootstrap CLI on the machine that has your books. It uploads them to the library's inbox in the bucket, then asks the server to import them:

```sh
cd server
export S3_BUCKET_NAME=your-bucket S3_KEY_PREFIX=bookorbit/ AWS_REGION=eu-west-1 \
       AWS_ACCESS_KEY_ID=AKIA... AWS_SECRET_ACCESS_KEY=...
pnpm cloud:push --library 1 --source /path/to/books --concurrency 4 \
  --trigger-url https://your-app.herokuapp.com --api-key bok_...
```

- Create the API key in BookOrbit under **Settings > API keys** with write access and the **Manage libraries** permission.
- `--dry-run` lists what would be uploaded. Files already in the inbox with the same size are skipped, so the command can be re-run after an interruption.
- The import runs on the dyno, `INGEST_CONCURRENCY` books at a time (1 by default on Heroku), and shows as a scan in the library. It records every object in `cloud_inbox_items`, so a dyno restart resumes where it stopped. Files that fail three times are left in the inbox and listed in the status counts.
- Each file is imported as one upload. Single-file audiobooks (M4B) import cleanly; a folder of MP3 chapters imports as separate files, so merge those into M4B first or add them to the book afterwards.

You can also drop files into `inbox/<libraryId>/` with the S3 console or any S3 tool, then press **Scan** on the library.

### Use books already in the bucket (for example the Library app's folder)

Books that are already in the same bucket don't need copying. In the library folder picker, open `s3-bucket`: it shows the bucket's folders, one level at a time. Pick the folder that holds the books as the library's folder (the Library app keeps downloads in `books`, so for example `/tmp/bookorbit/libraries/s3-bucket/books`). Creating the library, and every **Scan** after that, imports the books in that folder:

- Each book is linked where it is. BookOrbit records the existing key and makes no copy.
- BookOrbit never deletes or overwrites those files. Deleting a book removes only BookOrbit's record. If BookOrbit changes a book's file (for example renaming, or writing metadata or a cover into it), the changed file is saved under BookOrbit's own prefix and the original stays as it was.
- Only book and audio formats are imported; images and other files are skipped. Each file is tracked in `cloud_inbox_items`, so a re-scan only imports new files, and a book you deleted is not imported again.
- If the other app moves or deletes a file, BookOrbit can no longer open that book.
- BookOrbit's own prefix is hidden from the picker.

The IAM user needs read access to that folder too. Add its prefix to the `s3:ListBucket` condition and add a read-only statement:

```json
{
  "Effect": "Allow",
  "Action": ["s3:GetObject"],
  "Resource": "arn:aws:s3:::your-bucket/books/*"
}
```

## Features that are off in cloud mode

These need a persistent local disk and are switched off when `STORAGE_DRIVER=s3`:

- **Folder watching and folder scans.** Scan imports the bucket inbox instead.
- **Library Dock drop folder.** Use the inbox instead.
- **Download-client fulfilment of book requests**, which hardlinks finished downloads into the library.
- **Read-aloud generation**, which needs the separate worker service.
- **Installing indexer plugins**, which are written to local disk.

Metadata write-back, file renames and chapter edits still work: they change the cached copy, which is pushed to S3 on the next sync pass. Run `POST /api/v1/cloud-storage/flush` before a planned restart to push pending changes right away. On a normal shutdown the app also flushes once.

## Try cloud mode locally

Set `STORAGE_DRIVER=filesystem` and `STORAGE_FILESYSTEM_ROOT=../local/object-store` in `server/.env`. Cloud mode then uses a local folder as the bucket, so the whole flow can be tested without AWS. Run `pnpm cloud:migrate` once after `pnpm db:migrate`.

## Merging a new BookOrbit release

See [UPSTREAM_SYNC.md](UPSTREAM_SYNC.md).
