import { basename, extname, isAbsolute, relative, sep } from 'path';

const MAX_FILENAME_LENGTH = 180;
const MAX_FOLDER_BYTES = 200;

function cleanSegment(name: string): string {
  return Array.from(name.normalize('NFC'), (char) => (char.charCodeAt(0) < 32 || char === '\u007f' || char === '/' || char === '\\' ? '_' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Keeps the original name readable in the bucket while removing separators and control characters. */
export function sanitizeKeySegment(name: string): string {
  const cleaned = cleanSegment(name);
  const safe = cleaned === '' || cleaned === '.' || cleaned === '..' ? 'file' : cleaned;
  if (safe.length <= MAX_FILENAME_LENGTH) return safe;
  const ext = extname(safe).slice(0, 16);
  return safe.slice(0, MAX_FILENAME_LENGTH - ext.length) + ext;
}

function truncateBytes(text: string, maxBytes: number): string {
  let bytes = 0;
  let out = '';
  for (const char of text) {
    bytes += Buffer.byteLength(char);
    if (bytes > maxBytes) break;
    out += char;
  }
  return out;
}

/** A folder name that works as an object key segment and as a directory on any system. `suffix` is never shortened. */
export function folderName(name: string, suffix = ''): string {
  const cleaned = cleanSegment(name).replace(/[<>:"|?*]/g, '_');
  const body = truncateBytes(cleaned, MAX_FOLDER_BYTES - Buffer.byteLength(suffix)).replace(/^[. ]+|[. ]+$/g, '');
  return `${body || 'Untitled'}${suffix}`;
}

/** The id keeps two editions with the same title and author apart. */
export function bookFolderName(bookId: number, title: string, author: string | null): string {
  return folderName(author ? `${title} - ${author}` : title, ` [${bookId}]`);
}

export function librariesPrefix(base: string): string {
  return `${base}libraries/`;
}

export function libraryFolderKey(base: string, libraryFolder: string): string {
  return `${librariesPrefix(base)}${libraryFolder}/`;
}

export function bookFolderKey(base: string, libraryFolder: string, bookFolder: string): string {
  return `${libraryFolderKey(base, libraryFolder)}${bookFolder}/`;
}

/** Where a file sits inside its book's folder: disc folders are kept, anything outside the folder is just its name. */
export function pathInBook(bookFolderPath: string | null, filePath: string): string {
  const rel = bookFolderPath ? relative(bookFolderPath, filePath) : '';
  const inside = rel !== '' && !isAbsolute(rel) && rel.split(sep)[0] !== '..';
  return (inside ? rel.split(sep) : [basename(filePath)]).map(sanitizeKeySegment).join('/');
}

/** "book.epub" becomes "book (2).epub". */
export function numberedKey(key: string, number: number): string {
  if (number < 2) return key;
  const ext = extname(key);
  return `${key.slice(0, key.length - ext.length)} (${number})${ext}`;
}

export function appDataKey(base: string, relativePath: string): string {
  return `${base}appdata/${relativePath
    .split(/[\\/]+/)
    .filter(Boolean)
    .join('/')}`;
}

export function appDataPrefix(base: string): string {
  return `${base}appdata/`;
}

const CONTENT_TYPES: Record<string, string> = {
  '.epub': 'application/epub+zip',
  '.kepub': 'application/epub+zip',
  '.pdf': 'application/pdf',
  '.mobi': 'application/x-mobipocket-ebook',
  '.azw': 'application/vnd.amazon.ebook',
  '.azw3': 'application/vnd.amazon.ebook',
  '.fb2': 'application/x-fictionbook+xml',
  '.cbz': 'application/vnd.comicbook+zip',
  '.cbr': 'application/vnd.comicbook-rar',
  '.cb7': 'application/x-cb7',
  '.djvu': 'image/vnd.djvu',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.m4b': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

export function contentTypeFor(filename: string): string {
  return CONTENT_TYPES[extname(filename).toLowerCase()] ?? 'application/octet-stream';
}

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const NOT_BOOKS = new Set(['.svg', '.ttf', '.otf', '.woff', '.woff2', '.json']);

/** A key whose file BookOrbit can import as a book: a known book or audio format, not an image. */
export function isImportableBookKey(key: string): boolean {
  if (key.endsWith('/')) return false;
  const ext = extname(key).toLowerCase();
  return ext in CONTENT_TYPES && !IMAGE_EXTENSIONS.has(ext) && !NOT_BOOKS.has(ext);
}
