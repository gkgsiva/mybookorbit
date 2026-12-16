import { extname } from 'path';

const MAX_FILENAME_LENGTH = 180;

/** Keeps the original name readable in the bucket while removing separators and control characters. */
export function sanitizeKeySegment(name: string): string {
  const cleaned = Array.from(name.normalize('NFC'), (char) =>
    char.charCodeAt(0) < 32 || char === '\u007f' || char === '/' || char === '\\' ? '_' : char,
  )
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const safe = cleaned === '' || cleaned === '.' || cleaned === '..' ? 'file' : cleaned;
  if (safe.length <= MAX_FILENAME_LENGTH) return safe;
  const ext = extname(safe).slice(0, 16);
  return safe.slice(0, MAX_FILENAME_LENGTH - ext.length) + ext;
}

export function bookFileKey(prefix: string, bookId: number, filePublicId: string, filename: string): string {
  return `${prefix}books/${bookId}/${filePublicId}/${sanitizeKeySegment(filename)}`;
}

export function appDataKey(prefix: string, relativePath: string): string {
  return `${prefix}appdata/${relativePath
    .split(/[\\/]+/)
    .filter(Boolean)
    .join('/')}`;
}

export function appDataPrefix(prefix: string): string {
  return `${prefix}appdata/`;
}

export function inboxPrefix(prefix: string, libraryId: number): string {
  return `${prefix}inbox/${libraryId}/`;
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

/** A key whose file BookOrbit can import as a book: a known book or audio format, not an image. */
export function isImportableBookKey(key: string): boolean {
  const ext = extname(key).toLowerCase();
  return ext in CONTENT_TYPES && !IMAGE_EXTENSIONS.has(ext);
}

/** True for keys BookOrbit itself writes (book files, app data, inbox), which a bucket folder import must skip. */
export function isOwnKey(prefix: string, key: string): boolean {
  if (prefix) return key.startsWith(prefix);
  return key.startsWith('books/') || key.startsWith('appdata/') || key.startsWith('inbox/');
}
