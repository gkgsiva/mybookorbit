# Custom Features

## Collection hierarchy

The collection hierarchy extension is isolated in:

- `server/src/db/schema/collection-hierarchy.ts`
- `server/src/modules/collection/`
- `client/src/features/collection/`
- `packages/types/src/collection.ts`

The extension reuses the upstream `collections`, `collection_books`, `libraries`, `books`, `authors`, and `book_series` tables. It does not duplicate core collection, book, file, author, or series records.

### Schema

`collection_hierarchy` stores:

- A collection id
- A nullable library id for legacy compatibility
- Collection type: `custom`, `author`, or `series`
- Optional author or series source ids
- Legacy assignment state
- Following and automatic-addition flags

Following and automatic addition default to disabled.

### Legacy collections

Migration `0190_add_collection_hierarchy.sql`:

- Creates one hierarchy row for every existing collection.
- Assigns one library when every existing membership belongs to that same library.
- Marks collections with no memberships or memberships spanning multiple libraries for explicit assignment.
- Never removes memberships or files.

The owner resolves legacy assignment in the collection editor. Incompatible memberships are shown before reassignment and are removed only with explicit confirmation.

### API

The collection controller extends existing collection routes with:

- Library-aware collection creation
- `GET /api/v1/collections/:id/library-assignment`
- `PATCH /api/v1/collections/:id/library-assignment`
- `GET /api/v1/collections/:id/source-books`

Collection create DTOs accept `libraryId`, `type`, `authorId`, and `seriesId`. Write operations require editor or owner access to the collection library. New memberships must belong to the collection library.

Public collection read sharing is preserved. Assigned public collections remain subject to the viewer's library access.

## Discovery previews

The add-books sheet offers Book, Author, and Series preview modes.

- Book previews reuse `useMetadataSearch` and `/api/v1/metadata-fetch/stream`.
- Author previews reuse `/api/v1/authors`.
- Series previews reuse `/api/v1/series`.
- Existing library matches reuse `/api/v1/books/search`, including file availability.

Preview-only actions do not create metadata-only books, files, or directories. Add-entire controls remain disabled.

## Modified upstream integration points

Milestones 1-3 modify:

- `server/src/db/schema/index.ts` to export the custom hierarchy schema.
- `server/src/modules/collection/*` for hierarchy, authorization, source lookup, and assignment.
- `packages/types/src/collection.ts` for shared collection fields.
- `client/src/features/collection/*` for library selection, typed creation, legacy assignment, and previews.
- `server/src/modules/book/book.repository.ts` to expose file availability in existing-library search results.

Core book and file storage schemas remain unchanged.
