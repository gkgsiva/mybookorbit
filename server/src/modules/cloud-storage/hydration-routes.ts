/**
 * Routes whose handlers open book files or app data from local disk. Before such a handler runs in
 * cloud mode, the hydration interceptor fetches what it will read. Patterns are Fastify route URLs
 * without the /api/v1 prefix; scripts/cloud/audit-fs-coupling.mjs lists handlers that may be missing.
 */
export interface HydrationRule {
  /** Route param holding a book file id: that file is fetched. */
  fileParam?: string;
  /** Route param holding a book id: the book's non-audio files are fetched. */
  bookParam?: string;
  /** Also fetch the book's audio files, for tools that read or rewrite them. */
  includeAudio?: boolean;
  /** Query param that names one book file of the book (EPUB reader). */
  fileQuery?: string;
  /** App data folder to fetch, built from route params and the signed-in user. */
  appDataDir?: (params: Record<string, string>, userId: number | null) => string | null;
  /** Query param holding a folder the library folder picker opens: bucket folders under the mount are mirrored first. */
  folderQuery?: string;
}

const authorDir = (param: string) => (params: Record<string, string>) => (/^\d+$/.test(params[param] ?? '') ? `authors/${params[param]}` : null);
const userDir = (params: Record<string, string>) => (/^\d+$/.test(params.id ?? '') ? `users/${params.id}` : null);
const currentUserDir = (_params: Record<string, string>, userId: number | null) => (userId ? `users/${userId}` : null);

export const HYDRATION_RULES: Record<string, HydrationRule> = {
  'GET /path': { folderQuery: 'path' },
  'GET /path/listing': { folderQuery: 'path' },
  'GET /books/files/:fileId/audioless-epub/download': { fileParam: 'fileId' },
  'GET /books/:id/metadata-from-file': { bookParam: 'id' },
  'POST /books/:id/re-extract-cover': { bookParam: 'id' },
  'POST /books/:id/embed-audio-cover': { bookParam: 'id', includeAudio: true },
  'POST /books/:id/rename-files': { bookParam: 'id', includeAudio: true },
  'POST /books/:id/write-and-rename': { bookParam: 'id', includeAudio: true },
  'DELETE /books/files/:fileId': { fileParam: 'fileId' },
  'GET /books/:bookId/chapters/ebook': { bookParam: 'bookId' },
  'GET /books/:bookId/chapters/embedded': { bookParam: 'bookId', includeAudio: true },
  'GET /books/:bookId/chapters/waveform': { bookParam: 'bookId', includeAudio: true },
  'POST /books/:bookId/chapters/analyze': { bookParam: 'bookId', includeAudio: true },
  'POST /books/:bookId/chapters/write': { bookParam: 'bookId', includeAudio: true },
  'POST /books/:bookId/chapters/jobs/write': { bookParam: 'bookId', includeAudio: true },
  'POST /books/:bookId/story-guide/match': { bookParam: 'bookId' },
  'GET /watch-downloads/files/:fileId': { fileParam: 'fileId' },
  'GET /djvu/files/:fileId/pages': { fileParam: 'fileId' },
  'GET /djvu/files/:fileId/pages/:pageIndex': { fileParam: 'fileId' },
  'GET /djvu/files/:fileId/pages/:pageIndex/text': { fileParam: 'fileId' },
  'GET /cbz/files/:fileId/pages': { fileParam: 'fileId' },
  'GET /cbz/files/:fileId/pages/:pageIndex': { fileParam: 'fileId' },
  'GET /epub/:bookId/info': { bookParam: 'bookId', fileQuery: 'fileId' },
  'GET /epub/:bookId/media-overlay': { bookParam: 'bookId', fileQuery: 'fileId' },
  'GET /epub/:bookId/media-overlay/file/*': { bookParam: 'bookId', fileQuery: 'fileId' },
  'GET /epub/:bookId/file/*': { bookParam: 'bookId', fileQuery: 'fileId' },
  'GET /tts/text/:bookFileId/:chapterIndex': { fileParam: 'bookFileId' },
  'POST /mobile/books/files/:fileId/locate-text': { fileParam: 'fileId' },
  'GET /opds/:bookId/download': { bookParam: 'bookId' },
  'GET /kobo/:deviceToken/v1/books/:bookId/download': { bookParam: 'bookId' },
  'GET /koreader/plugin/catalog/files/:fileId/download': { fileParam: 'fileId' },
  'POST /email/send/quick/:bookId': { bookParam: 'bookId' },
  'GET /authors/:id/thumbnail': { appDataDir: authorDir('id') },
  'GET /authors/:id/image': { appDataDir: authorDir('id') },
  'POST /authors/:id/image': { appDataDir: authorDir('id') },
  'DELETE /authors/:id/image': { appDataDir: authorDir('id') },
  'GET /koreader/plugin/catalog/authors/:authorId/photo': { appDataDir: authorDir('authorId') },
  'GET /users/:id/avatar': { appDataDir: userDir },
  'POST /users/me/avatar': { appDataDir: currentUserDir },
  'DELETE /users/me/avatar': { appDataDir: currentUserDir },
  'GET /fonts/:id/file': { appDataDir: currentUserDir },
};

export function hydrationRuleFor(method: string, routeUrl: string | undefined, apiPrefix = '/api/v1'): HydrationRule | null {
  if (!routeUrl) return null;
  const path = routeUrl.startsWith(apiPrefix) ? routeUrl.slice(apiPrefix.length) : routeUrl;
  return HYDRATION_RULES[`${method.toUpperCase()} ${path}`] ?? null;
}
