import { registerAs } from '@nestjs/config';

export interface ServerFilesConfig {
  url: string;
  accessKey: string;
  secretKey: string;
  /** The server's own certificate, for an address without one from a known authority, such as a bare IP. */
  certificate: string | null;
}

/** Takes the PEM text or, because that has line breaks, the same in base64. */
function readCertificate(value: string | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  return text.includes('BEGIN CERTIFICATE') ? text : Buffer.from(text, 'base64').toString('utf8');
}

/** The book server's address without a trailing slash, and its key; null unless all three are set and usable. */
export function readServerFilesConfig(env: NodeJS.ProcessEnv): ServerFilesConfig | null {
  const url = env.BOOK_SERVER_URL?.trim().replace(/\/+$/, '') ?? '';
  const accessKey = env.BOOK_SERVER_ACCESS_KEY?.trim();
  const secretKey = env.BOOK_SERVER_SECRET_KEY?.trim();
  if (!accessKey || !secretKey || !/^https?:$/.test(URL.parse(url)?.protocol ?? '')) return null;
  return { url, accessKey, secretKey, certificate: readCertificate(env.BOOK_SERVER_CERT) };
}

export const serverFilesConfig = registerAs('serverFiles', () => ({ server: readServerFilesConfig(process.env) }));
