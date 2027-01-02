import { registerAs } from '@nestjs/config';

export interface ServerFilesConfig {
  url: string;
  accessKey: string;
  secretKey: string;
}

/** The book server's address without a trailing slash, and its key; null unless all three are set and usable. */
export function readServerFilesConfig(env: NodeJS.ProcessEnv): ServerFilesConfig | null {
  const url = env.BOOK_SERVER_URL?.trim().replace(/\/+$/, '') ?? '';
  const accessKey = env.BOOK_SERVER_ACCESS_KEY?.trim();
  const secretKey = env.BOOK_SERVER_SECRET_KEY?.trim();
  if (!accessKey || !secretKey || !/^https?:$/.test(URL.parse(url)?.protocol ?? '')) return null;
  return { url, accessKey, secretKey };
}

export const serverFilesConfig = registerAs('serverFiles', () => ({ server: readServerFilesConfig(process.env) }));
