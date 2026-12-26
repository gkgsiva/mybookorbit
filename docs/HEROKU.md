# Running BookOrbit on Heroku with Amazon S3

This fork can run BookOrbit on Heroku. Heroku dynos have an ephemeral filesystem, so in cloud mode:

- **Book files** live in an S3 bucket. PostgreSQL stores each file's object key in `cloud_book_file_objects`.
- **Covers, author photos, avatars, fonts and icons** are mirrored to the same bucket under `siva/data/appdata/`, in the same layout as `APP_DATA_PATH`.
- **The catalog** (books, metadata, series, collections, shelves, smart scopes, reading progress, sessions) is in Heroku Postgres, as it always is in BookOrbit. Library views and search read only from Postgres and never list the bucket.
- **Local disk is only a cache.** When a reader, a device download or a metadata read needs a file, the dyno fetches it into `/tmp`. Local writes are pushed to the bucket within about 30 seconds, and the oldest cached files are evicted once `CACHE_MAX_BYTES` is reached.

Cloud mode is turned on by `STORAGE_DRIVER=s3`. With it unset, BookOrbit behaves exactly like upstream.

## How files move

| Action                                        | What happens                                                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create a library                              | It gets a folder of its own, `siva/data/libraries/<library name>/`. No folder has to be chosen.                                                         |
| Add a book with only metadata                 | It gets its folder right away: `<title> - <author> [<book id>]/` inside the library folder.                                                             |
| Add files to a book                           | Each file goes into the folder of that book. The upload is reported done only after S3 has the file.                                                    |
| Upload a new book                             | The file is read for its title and author, the book gets its folder, and the file is stored there. If S3 refuses it, the book is not created.           |
| Copy files straight into a book folder in S3  | Press **Scan** on the library, or set a schedule. The files are attached to that book and stay where they are. Files outside a book folder are ignored. |
| Put a book in collections or series           | Only the database changes. No folder and no copy is made.                                                                                               |
| Rename a library, or change a title or author | Folder names never change, because S3 cannot rename a folder.                                                                                           |
| Move a book to another library                | Its folder moves to the other library.                                                                                                                  |
| Merge books                                   | All files end up in the folder of the book that stays.                                                                                                  |
| Delete a file or a book                       | The files are deleted from S3 right after. Files BookOrbit does not know about are left.                                                                |
| Delete a library                              | Its files stay in S3 unless **Also delete the files in S3** is ticked.                                                                                  |
| Read in the browser                           | EPUB, CBZ and DjVu readers fetch the file into the cache first. PDFs and audiobooks stream byte ranges from S3 through the app.                         |
| Download a file                               | The app answers with a redirect to a pre-signed S3 URL that lives 5 minutes (`S3_PRESIGN_TTL_SECONDS`).                                                 |
| Kobo, OPDS, KOReader, send to e-reader        | The file is fetched into the cache, then served or converted as usual.                                                                                  |

Everything is under `S3_BASE_FOLDER` (default `siva/data`):

```
siva/data/
  libraries/
    Science Fiction/
      Dune - Frank Herbert [12]/
        Dune.epub
        Dune.m4b
  appdata/covers/<bookId>/...      cover, display and thumbnail images
  appdata/authors/<authorId>/...   author photos
  appdata/users/<userId>/...       avatars and personal fonts
  appdata/fonts/, appdata/icons/   server fonts and custom icons
```

- A leading slash in `S3_BASE_FOLDER` is dropped. S3 would show it as a folder without a name.
- BookOrbit writes and cleans up only inside this folder. The old library's files under `bookorbit/` and other apps' files are never touched.
- The number in the folder name is the book's id. It keeps two editions with the same title and author apart.
- If a file with the same name is already in the folder and BookOrbit does not know it, the new file is stored as `name (2).epub`.
- The book's **Files** tab shows its S3 folder, with a button to copy the path.
- A library name used by an earlier, deleted library whose files were kept gets a number: `Science Fiction (2)`.

## 1. Create the S3 bucket

### Already have a bucket?

BookOrbit can share a bucket with the old library or with the Library app. The config vars stay as they are: `S3_BUCKET` or `S3_BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `S3_ENDPOINT_URL` (only for a non-AWS store) and Bucketeer's `BUCKETEER_*` variables are all read. `S3_KEY_PREFIX` from the old setup is ignored.

Check one thing: if the AWS user's policy only allows `bookorbit/*`, add `siva/data/*` as shown below.

### New bucket

1. Create a bucket in the region you will use, with **Block all public access** turned on. Turning on **Versioning** is recommended, so a deleted book can be recovered.
2. Set `S3_BASE_FOLDER` if BookOrbit should use another folder than `siva/data`.
3. Create an IAM user for the app with this policy (replace `your-bucket`, and `siva/data/` if you use another base folder):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::your-bucket",
      "Condition": { "StringLike": { "s3:prefix": ["siva/data/*"] } }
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
      "Resource": "arn:aws:s3:::your-bucket/siva/data/*"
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

5. Add a lifecycle rule that aborts incomplete multipart uploads after 1 day.

Any S3-compatible store works too (Cloudflare R2, Backblaze B2, MinIO): set `S3_ENDPOINT`, and `S3_FORCE_PATH_STYLE=true` if the store needs it.

## 2. Create the Heroku app

The app runs on Heroku's container stack. Heroku's builder has no BuildKit, so `heroku.yml` builds `Dockerfile.heroku`: the same `Dockerfile` as the Docker image without its `RUN --mount` cache flags, generated by `node scripts/cloud/gen-heroku-dockerfile.mjs`. Rerun that script after every change to `Dockerfile` (the cloud audit checks it). Poppler, ffmpeg, djvulibre and kepubify are all present. `heroku.yml` defines the processes:

- `release`: runs BookOrbit's migrations, then the cloud storage migrations.
- `web`: starts the server on `$PORT`.

`heroku.yml` defaults `NODE_OPTIONS` to `--max-old-space-size=256 --max-semi-space-size=4` (a `NODE_OPTIONS` config var wins) and adds curl to the image so the release phase output shows in the dashboard. Set `JWT_SECRET` yourself. `APP_URL` defaults to the app's Heroku domain when Dyno Metadata is on (`heroku labs:enable runtime-dyno-metadata`); set it when you use your own domain.

### Deploy from the Heroku dashboard (no GitHub Actions minutes)

Heroku builds `heroku.yml` itself, so a deploy needs no GitHub Actions:

1. App, **Deploy** tab, **Deployment method**: **GitHub**. Connect your GitHub account if asked, search for the repository and press **Connect**.
2. **Manual deploy**: pick the branch and press **Deploy Branch**. Heroku builds `Dockerfile.heroku`, runs the release phase (migrations), then restarts the web dyno with the dyno type set under Resources.
3. Optional: **Enable Automatic Deploys** to deploy every merge.

The build log shows on the same page, and the release phase output under **Activity**. The older GitHub Action (`.github/workflows/heroku-container-deploy.yml`) still works and does the same through the Container Registry, but it uses Actions minutes.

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
  S3_BASE_FOLDER=siva/data \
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
2. Create a library. It only needs a name and an icon.
3. Check `GET /api/v1/cloud-storage/status` (admins with Manage libraries). It shows the bucket, stored files and bytes, files not yet uploaded, cache use and scan results.

## 4. Add many files at once

Add the books first, so each one has its folder. Then copy the files into those folders with the S3 console or any S3 tool, for example:

```sh
aws s3 cp Dune.epub "s3://your-bucket/siva/data/libraries/Science Fiction/Dune - Frank Herbert [12]/"
```

Press **Scan** on the library. Each file is downloaded once to read its details, then linked where it is. The scan handles `INGEST_CONCURRENCY` files at a time (1 by default on Heroku). A file that fails three times is skipped until it changes; the status route shows the counts.

Files elsewhere in the bucket, such as those of the old library, can be copied to their books from the app: see [Getting files for books](GET_BOOK_FILES.md). To carry over avatars, personal fonts, server fonts and icons, see [Switching the live app](SWITCH_OVER.md).

## Features that are off in cloud mode

These need a persistent local disk and are switched off when `STORAGE_DRIVER=s3`:

- **Folder watching and folder scans.** Scan looks in the book folders in the bucket instead.
- **Library Dock drop folder.**
- **Download-client fulfilment of book requests**, which hardlinks finished downloads into the library.
- **Read-aloud generation**, which needs the separate worker service.
- **Choosing library folders, read-only libraries and one book per file.** Every library keeps one folder per book.
- **Installing indexer plugins**, which are written to local disk.

Metadata write-back, file renames and chapter edits still work: they change the cached copy, which is pushed to S3 on the next sync pass. Run `POST /api/v1/cloud-storage/flush` before a planned restart to push pending changes right away. On a normal shutdown the app also flushes once.

## Try cloud mode locally

Set `STORAGE_DRIVER=filesystem` and `STORAGE_FILESYSTEM_ROOT=../local/object-store` in `server/.env`. Cloud mode then uses a local folder as the bucket, so the whole flow can be tested without AWS. Run `pnpm cloud:migrate` once after `pnpm db:migrate`.

## Merging a new BookOrbit release

See [UPSTREAM_SYNC.md](../UPSTREAM_SYNC.md).
