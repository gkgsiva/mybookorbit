# BookOrbit Fork: Custom Library Features

This guide covers the fork's library and collection features. It uses the labels shown in the English interface. Available actions depend on your library and collection permissions.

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

### Create an author or series collection

1. From the selected library's **Collections in this library** panel, choose **Create collection**.
2. Select **Author collection** or **Series collection** as the **Collection type**.
3. Search for the existing author or series in that library and select the intended result.
4. The selected source name is suggested as the collection name. Edit it if desired, then choose **Create**.

New collections do not follow sources or automatically add books. Both settings remain off until an owner changes them.

## Discover and add books

Open a collection and choose **Add books**, or use the existing **Manage Collections** sheet from book selection actions. In the sheet:

1. Select the destination library and compatible collection.
2. Choose **Book**, **Author**, or **Series** and search.
3. Review the returned metadata and any existing-library match or file indicator.
4. For a single book result, choose **Add individual**. For an author or series result, select books with the checkboxes, use **Select all visible** or **Select all discovered** as needed, and choose **Add selected**.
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
3. Review any identity-match warning. When possible matches are shown, explicitly choose the existing book or choose the option to create a new book; the app does not adopt a match automatically.
4. Wait for the upload to finish. On success, the existing book keeps its ID, metadata, and collection memberships, and its file availability refreshes.

The existing upload workflow validates and stages the file. It supports the file formats accepted by the server's library configuration. Do not attach a file to a different book just because its title looks similar.

## Following and discovery review

Following controls are available on author and series collections to their owners:

1. Choose **Follow** to enable periodic checks.
2. Optionally choose **Enable automatic addition**. It is off by default. Confident matches may be added as metadata-only books; ambiguous matches remain for review.
3. Choose **Check for new books** to run a manual check.
4. Review the collection's discovery entries. Choose **Add** for one pending item or select pending items and choose **Add selected**. Use **Dismiss** for unwanted items and **Retry** for failed entries. Resolve any ambiguous existing-book match before adding.
5. Use **Unfollow** to stop future scheduled checks. Existing books and review history are retained.

The library's **Collections in this library** panel shows pending or failed discovery counts. Open the relevant author or series collection to review the entries. Provider results are not guaranteed to be a complete bibliography or series list; a missing result does not remove a book from the collection.

## Complete examples

### 1. Fantasy library with The Stormlight Archive

1. Create a library named **Fantasy**, completing the required folder setup even if the folder is initially empty.
2. Open **Fantasy** and choose **Create collection**.
3. Select **Series collection**, search for **The Stormlight Archive**, and choose the correct series result.
4. Keep following and automatic addition disabled unless you explicitly want them.
5. Open the collection, choose **Add books**, and review the discovered books. Select the wanted volumes, then choose **Add selected**.
6. Use **With Files** or **Without Files** to browse the collection by attachment status. Attach files later from each book's **Files** tab.

Only books returned by the available metadata sources are offered. The collection does not invent missing volumes.

### 2. Brandon Sanderson author collection with metadata-only books

1. In **Fantasy**, choose **Create collection**, select **Author collection**, search for **Brandon Sanderson**, and select the matching author.
2. Create the collection without enabling following or automatic addition.
3. Open it and choose **Add books**. Search or browse the author results and select the books you want.
4. Choose **Add selected** and review the outcome counts. Books without a file appear as normal entries labeled **No File Attached**.
5. To add an EPUB to one of these existing records later, open its details, go to **Files**, and choose **Add File**.

### 3. Follow a series and discover new volumes

1. Open an author or series collection and choose **Follow**.
2. Leave automatic addition off if you want to review every discovery yourself.
3. Choose **Check for new books**. If the provider returns new candidates, review the entries in the collection.
4. Choose **Add** for intended candidates, use **Dismiss** for irrelevant ones, and choose **Retry** for failed entries. If a candidate may match an existing library book, resolve that choice before adding.
5. The collection and library review counts refresh after changes. Future checks are periodic while following remains enabled.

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

- Author and series results depend on the metadata providers and are not guaranteed complete.
- Follow checks are bounded and periodic; they do not download book files.
- Automatic addition is disabled by default and does not resolve ambiguous matches without review.
- The browser's book lists are paginated; a “select all discovered” action applies to the bounded result set reported by the provider, not to an independently verified complete bibliography.
- **Without Files** can include both metadata-only books and scanner-missing books. Use the book card status and the library/collection availability counts to distinguish them.
