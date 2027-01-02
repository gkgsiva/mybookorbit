# BookOrbit Fork: Custom Library Features

This guide covers the fork's library and collection features. It uses the labels shown in the English interface. Available actions depend on your library and collection permissions.

Readers who only want to find and read books can use the shorter manual in the app: **Help**, then **User manual**.

## Libraries and collections

### Create a library

1. Open the Libraries page and choose **Create Library**.
2. Enter a name and complete the required setup, including at least one library folder.
3. Choose **Create Library** to save.

A configured folder does not need to contain books. You can organize metadata-only records before attaching any files.

### Create a custom collection

1. Open the library where the collection belongs.
2. In **Collections in this library**, choose **Create collection**.
3. Confirm the library, select **Custom**, and enter a name.
4. Choose an icon, optionally enter a description, and choose **Create**.

Custom collections are manually managed. They do not have following controls.

To remove books from a collection, open it, select the books, and use the collection removal action. Removing membership does not delete the book or its files.

### Collections of readers

Someone who can open a library but not edit it can still make collections in it, for themselves. Such a collection is private and hand-picked, and it only holds books of that library that have files. In a mixed selection, books without files are left out and the app says how many. There can be up to 20 collections per person in each library, with up to 500 books each. Sharing a collection, author and series collections, following, and **Find new books** still need editor access.

### Create an author or series collection

1. From the selected library's **Collections in this library** panel, choose **Create collection**.
2. Select **Author collection** or **Series collection** as the **Collection type**.
3. Type the author or series and choose **Show books**. It does not need to have a book in the library yet. If it does, you can pick it from the list under the field.
4. The next window lists the library's books by that author or in that series, together with the books the metadata providers know. Each one says **In library, has files**, **In library, no files**, or **Not in library**. Filter the list with **All**, **In library**, and **Not in library**.
5. Tick the books you want and choose **Next**. If a book is missing, search for its title at the bottom of the window.
6. The name and an icon are filled in. Change them if desired, then choose **Create**.

A chosen book that is in the library is added to the collection as it is. A chosen book that is not in the library is created with metadata only and then added. **May be in library** means that the library has a similar book: choose that book or **Add as a new book, details only** under the title. If some books cannot be added, the window names them and offers **Retry**.

For an author, the window groups the books by series in reading order, with **Standalone books** last. Tick the box next to a series name to choose the whole series. A new book is saved under the library's spelling of its series.

In a series collection, providers sometimes return books without saying which series they are in. They are left out of the list until you choose to show them.

New collections do not follow sources or automatically add books. Both settings remain off until an owner changes them.

### Browse an author collection by series

While an author collection is sorted by **Series**, which is how it starts, the grid and list views show one section per series in reading order and **Standalone books** at the end. Each heading gives the number of books, how many have no file, and a link to the series page. A book that belongs to several series appears under its main one.

Turn on **Collapse series** in the view options to see one card per series instead. Another sort shows the books without sections.

## Discover and add books

To add books already in the library, open the destination collection, choose **Add books**, search, select books, and confirm the selection.

To add books that are not in the library yet, choose **Find new books** on a library or collection page (on a phone it is in the page menu; an empty library also shows it in the middle of the page). Search by title or ISBN and choose **Add** next to a result. On a library page this needs the edit metadata permission and editor access to the library. In an author collection the search is already limited to that author. An author or series collection accepts only results that name its author or series, and says so next to the others. If a similar book is already in the library, the result says so and offers **Add anyway**.

You can also search metadata providers or add books associated with an existing library author or series from a selection: select a book in the library, choose **Add to collection**, and use the **Manage Collections** sheet:

1. Select the destination library and a compatible collection.
2. Choose **Book**, **Author**, or **Series** and search.
3. **Book** searches metadata providers. **Author** and **Series** search authors and series already present in the selected library. Review the results and any existing-library match or file indicator.
4. For a single book result, choose **Add individual**. For an author or series result, open it, select books with the checkboxes, use **Select all visible** or **Select all discovered** as needed, and choose **Add selected**.
5. Review the processed, created, reused, already-present, failed, and ambiguous results. Retry failed items when offered; ambiguous matches require review rather than being silently chosen.

Adding a discovered book can create a metadata-only record or reuse a matching book already in the library. Existing file-backed books remain the same books. Collection membership writes are idempotent.

## Metadata-only books and file availability

A metadata-only book is a normal library record with metadata and a cover, but no attached book file. Its card says **No File Attached**. This differs from a scanner-missing physical file, which retains its missing-file status and warning.

Use the search field to find books within the current library or collection. Use the **File availability** filter in a library or collection to select:

- **All Books**
- **With Files**
- **Without Files**

Filtering is server-side and works with search, sorting, and pagination. The filter does not change the scanner's missing-file status.

## Attach a file

1. Open the metadata-only book's details and choose the **Files** tab.
2. Choose **Add File**, select a supported file, and follow the upload flow.
3. Choose **Upload** and wait for it to finish. Close the dialog to refresh the file list. The existing book keeps its ID, metadata, and collection memberships, and its file availability refreshes.

This action attaches the file directly to the book you opened. The separate library **Upload** workflow may offer possible matches; review those matches before choosing an existing book. Do not attach a file to a different book just because its title looks similar.

Adding a file requires library access, the upload permission, and a writable library. If the file's embedded metadata resolves to a folder already owned by another book, the upload is rejected rather than overwriting that book. Check the file metadata and library naming pattern before retrying.

## Following and discovery review

Following controls are available on author and series collections to their owners:

1. Choose **Follow** to enable periodic checks.
2. Optionally choose **Enable automatic addition**. It is off by default. Confident matches may be added as metadata-only books; ambiguous matches remain for review.
3. Choose **Check for new books** to run a manual check.
4. Review the collection's discovery entries. For an ambiguous match, compare the listed books and select the existing book, or select **Create a separate book** if you have verified it is different. Then choose **Add**, or select pending items and choose **Add selected**. Use **Dismiss** for unwanted items and **Retry** for failed entries. If matches change, review the updated list again. A failed separate-book decision is retained for retry when the failure is recorded; after an interruption, confirm the choice again if prompted.
5. Use **Unfollow** to stop future scheduled checks. Existing books and review history are retained.

The library's **Collections in this library** panel shows pending or failed discovery counts. Open the relevant author or series collection to review the entries. Provider results are not guaranteed to be a complete bibliography or series list; a missing result does not remove a book from the collection.

To hear about new books without looking, see [New-book alerts](NEW_BOOK_ALERTS.md).

## Complete examples

### 1. Fantasy library with The Stormlight Archive

1. Create a library named **Fantasy**, completing the required folder setup even if the folder is initially empty.
2. Open **Fantasy** and choose **Create collection**.
3. Select **Series collection**, search for **The Stormlight Archive**, and choose **Show books**. Tick the volumes you want, choose **Next**, then **Create**.
4. Keep following and automatic addition disabled unless you explicitly want them.
5. To add more volumes later, open the collection and choose **Add books** for volumes already in the library, or **Find new books** for others.
6. Use **With Files** or **Without Files** to browse the collection by attachment status. Attach files later from each book's **Files** tab.

The collection does not invent missing volumes.

### 2. Brandon Sanderson author collection with metadata-only books

1. In **Fantasy**, choose **Create collection**, select **Author collection**, type **Brandon Sanderson**, and choose **Show books**.
2. Tick the books you want, choose **Next**, then **Create**.
3. Leave following and automatic addition off.
4. Open the collection. Books without a file appear as normal entries labeled **No File Attached**. Use **Find new books** to add books that are not in the library yet.
5. To add an EPUB to one of these existing records later, open its details, go to **Files**, and choose **Add File**.

### 3. Follow a series and discover new volumes

1. Open an author or series collection and choose **Follow**.
2. Leave automatic addition off if you want to review every discovery yourself.
3. Choose **Check for new books**. If the provider returns new candidates, review the entries in the collection.
4. Choose **Add** for intended candidates, use **Dismiss** for irrelevant ones, and choose **Retry** for failed entries. If a candidate may match an existing library book, resolve that choice before adding.
5. The collection and library review counts refresh after changes. Future checks are periodic while following remains enabled.

## Invite people

Open **Users** in the admin settings and use the **Invite link** card to create one link that you can share. People who sign up through it cannot sign in until you choose **Approve** under **Pending requests**. Then open the person in the user list to set permissions and library access. See [INVITES.md](INVITES.md) for the steps.

## Files in S3

When BookOrbit runs with S3 storage, creating a library asks for no folder. Each library gets its own folder in S3, and each book gets a folder inside it as soon as it is added, even with metadata only. Collections and series never create folders or copies.

- Open a book, then **Files**, to see its S3 folder and copy the path.
- Add files on that tab, or copy them into the folder with an S3 tool and press **Scan** on the library.
- Deleting a library keeps its files in S3 unless you tick **Also delete the files in S3**.

See [HEROKU.md](HEROKU.md) for the folder layout and setup.

## Get files from the bucket, IRC, MyAnonamouse or scurry

- Open a book, then **Files**, for **Choose from bucket**, **Choose from server**, **Get from IRC**, **Get from MyAnonamouse** and **Open in scurry**.
- **Get from MyAnonamouse** searches there, has your qBittorrent download the torrent you pick, and adds the ebook to the book. You can leave the page meanwhile. An administrator turns it on in **Settings**, then **Requests**.
- Open a library and press **Create books from the bucket** to make books from ebook files you already have in S3: all clear ones at once, the others after a look.
- Open a library and press **Match files from the bucket** to find files for all of its books without one.
- **Choose from server** shows the book files on a server of your own and copies the one you pick to S3.
- A file from the bucket is copied into the book's folder. The original stays where it is.
- Which buttons show depends on the server's settings and your permissions. See [GET_BOOK_FILES.md](GET_BOOK_FILES.md).

## Install the app and read offline

Use the install icon at the bottom of the sidebar to open BookOrbit from its own icon. On iPhone and iPad it shows the Add to Home Screen steps instead.

- On a book's page, press the cloud button next to Download to keep the book on this device.
- On a series or collection page, press **Keep offline** to keep every book in it. Books without a file are counted and skipped.
- Open **Offline library** (at the bottom of the sidebar) to read or remove kept books, or to browse your collections. Both work without a connection.
- A cloud with a check mark on a cover, or **On this device** in the offline library, means the book is kept on this device.
- Bookmarks, highlights and notes made without a connection are saved on the device and sent when you are back online.

See [OFFLINE_READING.md](OFFLINE_READING.md) for formats and limits.

## Troubleshooting

- **A collection is not listed:** Check that the selected library is the intended one and that you have access to it. Collections are library-scoped.
- **A collection action is unavailable:** Ask an owner or administrator to check your library permissions.
- **A book says “No File Attached”:** This is a metadata-only record, not a scanner error. Use **Add File** from its **Files** tab if you have upload permission.
- **A book shows a missing-file warning:** The scanner expects a physical file that it cannot find. This is different from a metadata-only record.
- **A provider search or source overview fails:** Retry the request. Provider outages and incomplete results do not alter existing books or collection memberships.
- **A bulk result is ambiguous:** Review the candidate identity and explicitly select the correct existing book, or leave it unresolved until you can verify it.
- **An upload reports a possible match:** Confirm the intended existing book or explicitly choose to create a new one. Do not rely on title alone.
- **A discovery check finds nothing:** The provider may have no new result or may return only partial coverage. A successful check does not prove that a bibliography or series is complete.

## Known limitations

- Milestone 8 accessibility checks covered automated axe scans of audited production-build states, keyboard navigation, dialog focus behavior, cover badges and hover labels, and selected-cover indicators against representative white and black cover artwork in both themes. Manual screen-reader testing was not available in the test environment; before release, verify collection navigation, discovery review and match selection, Create Separate Book, file attachment, following controls, and error announcements with VoiceOver, NVDA, or Orca. These checks are targeted verification, not accessibility certification.
- Author and series results depend on the metadata providers and are not guaranteed complete.
- The **Manage Collections** author and series searches use library records only.
- Opening **Manage Collections** from library selection requires an existing selectable book. In an empty library, use **Find new books**.
- Deleting a library keeps its collections. They are empty, stop following, and need a new library before books can be added.
- Follow checks are bounded and periodic; they do not download book files.
- Automatic addition is disabled by default and does not resolve ambiguous matches without review.
- Automatic matching considers provider identifiers, ISBNs, titles, author and series details, and linked editions. Similarity matching can still miss variants. Review provider results with auto-add disabled when identity is uncertain. If too many possible matches are found, review cannot proceed until the ambiguity is reduced.
- An existing book selected for an author or series collection must already be associated with that collection's author or series.
- The browser's book lists are paginated; **Select all discovered** does not establish a complete bibliography.
- **Without Files** can include both metadata-only books and scanner-missing books. Use the book card status and the library/collection availability counts to distinguish them.
