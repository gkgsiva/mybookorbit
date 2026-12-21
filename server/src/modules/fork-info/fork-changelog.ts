import type { ForkInfoResponse } from '@bookorbit/types';

/**
 * The fork's own releases, newest first, and the BookOrbit release it is based on. The About this
 * build page reads this; CHANGELOG.md is generated from it (node scripts/cloud/gen-changelog.mjs).
 */
export const FORK_CHANGELOG: Pick<ForkInfoResponse, 'base' | 'repository' | 'releases'> = {
  base: { name: 'BookOrbit', version: 'v3.13.0', commit: 'c79c0a5', url: 'https://github.com/bookorbit/bookorbit/releases/tag/v3.13.0' },
  repository: 'https://github.com/gkgsiva/mybookorbit',
  releases: [
    {
      version: '0.13.1',
      date: '2026-12-21',
      title: 'Followed series in one language, locked fields kept',
      pulls: [24],
      changes: [
        'A followed series keeps the language most of its books are in: a translation listed at the same number (such as a German edition of an English series) is no longer picked, and a To download book added that way is removed at the next sync.',
        'A book keeps up to 10 Hardcover series instead of 3, so a book in a series and its wider universe (such as Jack Ryan, Jr. and Jack Ryan Universe) has its number in each.',
        'The Hardcover sync no longer overwrites a metadata field you locked on a book. Unlocked fields still follow Hardcover when its data for the book changes.',
      ],
    },
    {
      version: '0.13.0',
      date: '2026-12-20',
      title: 'Followed Hardcover series as collections',
      pulls: [23],
      changes: [
        'Each series you follow on Hardcover becomes a collection in series order, and every book of it is in the library: volumes you do not have yet are added as To download. Turn it off with Followed series under Settings on the Hardcover page.',
        'Every book linked to Hardcover now takes its series from Hardcover at each sync, also books that are on none of your lists or shelves (for example ones matched to a bucket file earlier). Series another metadata source added are replaced.',
        'Each sync clears the series length of the series whose books are all in Hardcover libraries, so the series counts left by earlier versions stop showing missing volumes. A series that also has books in another library keeps its length.',
      ],
    },
    {
      version: '0.12.0',
      date: '2026-12-19',
      title: 'Hardcover libraries mirror Hardcover',
      pulls: [22],
      changes: [
        'A Hardcover library now holds only the books on your Hardcover lists and shelves. Followed series and series of books you read no longer add books, and the series gap filling (the Series gaps tab) is gone.',
        'Collections are only your lists and shelves. Series collections are removed at the next sync, and so are books without a file that were only there through a series. Books with a file stay.',
        "Each book's series are exactly its Hardcover series, and BookOrbit no longer stores a series length from Hardcover, so series pages stop showing volumes you do not have as gaps.",
        'A book without a file shows a To download panel on its page with Get from IRC, Open in scurry and Match a bucket file. When SCURRY_URL is not set (or IRC_ENABLED is false), the panel and the Not matched tab say so.',
      ],
    },
    {
      version: '0.11.1',
      date: '2026-12-18',
      title: 'Metadata write-back with S3 storage',
      pulls: [21],
      changes: [
        'Saving metadata with write-back on no longer fails with "file write failed: ENOENT": the book file is fetched from S3 before it is written, and the changed file is uploaded right after.',
        "File renames after a save fetch and upload the files the same way. A file linked from another app's folder is still never overwritten: the changed copy gets its own key.",
      ],
    },
    {
      version: '0.11.0',
      date: '2026-12-18',
      title: 'Keep a whole series or collection offline',
      pulls: [20],
      changes: [
        'Series and collection pages have a Keep offline button that saves every book in them on the device, one at a time, with progress and a Stop button. Books already kept are skipped.',
        'A book that fails is listed and the rest carry on; running out of space stops the run. Remove takes every kept book of that series or collection off the device again.',
        'The panel shows how much the app stores on the device and asks the browser to protect kept books from automatic clearing.',
      ],
    },
    {
      version: '0.10.0',
      date: '2026-12-18',
      title: 'Invite link with approval',
      pulls: [19],
      changes: [
        'Settings > Users has an Invite link card: create one shared link (/join/...), copy it, replace it with a new one or turn it off.',
        'People who sign up through the link start suspended and show up under Pending requests. Approve turns the account on; Reject deletes it.',
        'Approved accounts get the Starting libraries and no other permissions. Open self-registration works as before.',
      ],
    },
    {
      version: '0.9.0',
      date: '2026-12-18',
      title: 'Keep offline for the web reader',
      pulls: [18],
      changes: [
        'Keep offline: a cloud button on the book page saves the book on the device, and the web reader opens it without a connection (EPUB, MOBI, AZW3, FB2, PDF).',
        'Offline books page, reachable from the sidebar and from the waiting-for-server screen when the app starts offline.',
        'Reading positions made offline are kept on the device and synced when the connection is back; a newer position from another device still wins.',
      ],
    },
    {
      version: '0.8.0',
      date: '2026-12-18',
      title: 'Open in scurry',
      pulls: [17],
      changes: [
        'With SCURRY_URL set, each book to download has an Open in scurry button that searches MyAnonamouse in scurry for its author and title, in a new tab.',
        'Only the browser opens scurry, so it can stay on the home network next to qBittorrent.',
      ],
    },
    {
      version: '0.7.0',
      date: '2026-12-17',
      title: 'Fill missing series volumes',
      pulls: [16],
      changes: [
        'Series gaps tab: each BookOrbit series of a Hardcover library is linked to its Hardcover series, and its missing volumes are added as books to download and to the series collection.',
        'Series linked through a Hardcover book fill automatically (up to 60 books); Fill gaps picks the Hardcover series for the rest.',
        'Each series can be set to Automatic, Fill, Show only or Ignore. Nothing is written to Hardcover.',
      ],
    },
    {
      version: '0.6.0',
      date: '2026-12-17',
      title: 'Matching fixes, cleanup and this page',
      pulls: [13, 14, 15],
      changes: [
        'Matching a file that another book in the same library already has moves the file to the Hardcover book and removes the emptied book.',
        'The exact-link badge reads Best match, and exact links are matched again after an earlier failure.',
        'IRC search shows a countdown while it waits for the search bot and ends with a clear message.',
        'Deleting a library frees its bucket files for matching right away and removes its empty Hardcover collections; leftovers are cleaned at startup.',
        'This About this build page and CHANGELOG.md.',
      ],
    },
    {
      version: '0.5.0',
      date: '2026-12-17',
      title: "Deploy with Heroku's own build",
      pulls: [10, 11, 12],
      changes: [
        'heroku.yml builds the image on Heroku (Deploy tab), so deploys use no GitHub Actions minutes.',
        "Dockerfile.heroku: the Dockerfile without BuildKit cache mounts, which Heroku's builder rejects.",
        'The release phase waits up to 30 s for Postgres and retries on connection errors.',
      ],
    },
    {
      version: '0.4.0',
      date: '2026-12-17',
      title: 'Hardcover automation, IRC download and Library app matching',
      pulls: [9],
      changes: [
        'Automatic Hardcover sync and bucket watcher.',
        'Series gaps and next to read, reading status back to Hardcover, ratings, genres and moods.',
        'Get from IRC for books without a file, ported from the Library app.',
        "Exact matches from the Library app's downloads table (read only), a bucket browser in Choose file, a To download badge and an All / Has file / To download filter.",
      ],
    },
    {
      version: '0.3.0',
      date: '2026-12-17',
      title: 'Create a library from Hardcover',
      pulls: [8],
      changes: [
        'Create from Hardcover: lists, Want to read and series become collections, every book starts without a file.',
        'Match books to bucket files in place, unmatch, change file, and fill a collection from a bucket folder.',
      ],
    },
    {
      version: '0.2.0',
      date: '2026-12-17',
      title: 'Heroku deploy and a shared database',
      pulls: [2, 3, 4, 5, 6, 7],
      changes: [
        'BookOrbit keeps its tables in its own Postgres schema (bookorbit), so it can share a database with other apps.',
        'Heroku Postgres connections default to SSL no-verify.',
        'Deploy workflow fixes: Docker v2 manifests, keeps the dyno type, defaults APP_URL, JWT_SECRET and NODE_OPTIONS.',
      ],
    },
    {
      version: '0.1.0',
      date: '2026-12-16',
      title: 'Run on Heroku with files in S3',
      pulls: [1],
      changes: [
        "Book files and covers live in S3; the dyno's disk is only a cache.",
        'Library folders can link existing bucket folders in place, without copies.',
        'Scanning, drop folder and file writeback are replaced by an on-demand bucket sync.',
      ],
    },
  ],
};
