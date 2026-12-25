# Switching the live app from main to main-new

`server/src/scripts/switch-over.ts` clears the old library out of a database that the fork's `main` branch has used, so `main-new` starts with an empty library and the same people.

**Status: ready to rehearse.** `main-new` now has the Heroku, S3, and own-schema code. Rehearse on a copy of the live database before touching the live app (step 2).

## What stays and what goes

| Kept                                                                  | Wiped                                                          |
| --------------------------------------------------------------------- | -------------------------------------------------------------- |
| Users, passwords, sign-ins, and API keys                              | Libraries, books, authors, series, and covers in the database  |
| Permissions and content restrictions                                  | Library access (the script lists it so you can grant it again) |
| Personal settings, including Kobo, KOReader, email, and Hardcover     | Reading progress, highlights, notes, ratings, and statistics   |
| Server settings, download clients, search sources, and single sign-on | Collections, saved filters, and book requests                  |
| The invite link and pending requests                                  | Hardcover libraries, logs, notifications, queues, and caches   |
| The migration history                                                 |                                                                |

The full list is in `server/src/scripts/switch-over-tables.ts`. Settings that name an old library (default library access and automatic Library Dock filing) are reset.

The script never contacts S3. Two effects to know about:

- Book files and covers of the old library stay in S3 under `bookorbit/`. The new library uses `siva/data/` and its clean-up never looks outside that folder. Delete `bookorbit/` by hand once you no longer need it.
- New books never reuse the id of a wiped book, so they cannot overwrite files stored under an old id.

## Steps

1. Check that the S3 key of the live app may read, write, list, and delete under `siva/data/` (see [HEROKU.md](HEROKU.md)). Then try `main-new` with a throwaway library on the real bucket.
2. Rehearse all of the steps below on a copy of the live database.
3. Put the live app in maintenance mode.
4. Make a backup. In the Heroku dashboard, open the Postgres add-on, then **Durability**, then **Create Manual Backup**, and note its id. Where `pg_dump` is installed, `--backup-file` can write one for you instead.
5. Deploy `main-new`. The release runs the migrations.
6. Preview. This changes nothing and prints the database name, the row counts, and the library access to grant again:

   ```sh
   node dist/scripts/switch-over.js --schema bookorbit
   ```

7. Run it with the database name from the preview:

   ```sh
   node dist/scripts/switch-over.js --schema bookorbit --backup-done b001 --confirm <database name>
   ```

8. Copy avatars, personal fonts, server fonts, and icons to the new folder. The first command only counts them; the originals stay:

   ```sh
   node dist/scripts/cloud/copy-user-files.js --from bookorbit
   node dist/scripts/cloud/copy-user-files.js --from bookorbit --copy
   ```

9. Restart the app and turn maintenance mode off. Create the libraries and grant access again.

From a source checkout, use `pnpm --filter server db:switch-over` with the same options. Leave `--schema` out if the tables are in `public`.

The wipe is one transaction. It is rolled back if any kept table would lose a row, or if the database has a table that nobody has made a decision about.

## Going back

Restore the backup and deploy `main` again. If other apps share the database, restore only BookOrbit's schema, because a full restore would also turn back the other apps. Drop the `bookorbit` schema first, then run `pg_restore --schema=bookorbit` on the backup.

## Keeping the script up to date

Every feature that adds a table must add it to `KEPT_TABLES`, `PARTLY_KEPT_TABLES`, or `WIPED_TABLES` in `switch-over-tables.ts`. `switch-over-tables.test.ts` fails until it does. A setting that stores a library or folder id belongs in `RESET_APP_SETTINGS`; no test catches that one.

`server/test/switch-over.test.ts` runs the script against PostgreSQL. It is opt-in with `BOOKORBIT_RUN_MIGRATION_E2E=1` and a disposable `DATABASE_URL`.
