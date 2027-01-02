import { spawn } from 'child_process';
import { createReadStream } from 'fs';
import { readdir, stat } from 'fs/promises';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { join } from 'path';

const BUCKET = '/books';

function xml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

async function listing(root: string, query: URLSearchParams): Promise<string> {
  const prefix = query.get('prefix') ?? '';
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const folders = new Set<string>();
  let contents = '';
  for (const entry of entries.filter((found) => found.isFile())) {
    const path = join(entry.parentPath, entry.name);
    const key = path.slice(root.length + 1);
    if (!key.startsWith(prefix)) continue;
    const slash = key.indexOf('/', prefix.length);
    if (query.get('delimiter') && slash >= 0) folders.add(key.slice(0, slash + 1));
    else contents += `<Contents><Key>${xml(key)}</Key><Size>${(await stat(path)).size}</Size></Contents>`;
  }
  const common = [...folders].map((folder) => `<CommonPrefixes><Prefix>${xml(folder)}</Prefix></CommonPrefixes>`).join('');
  return `<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${contents}${common}</ListBucketResult>`;
}

/**
 * Offers the folder `<parent>/books` the way docs/GET_BOOK_FILES.md sets it up. With E2E_RCLONE, the path
 * of an rclone program, the real server runs; otherwise a stand-in answers the two requests BookOrbit makes.
 */
export async function startBookServer(parent: string, accessKey: string, secretKey: string): Promise<{ url: string; stop: () => void }> {
  const root = join(parent, BUCKET);
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    if (!request.headers.authorization?.includes(`Credential=${accessKey}/`)) return void response.writeHead(403).end();
    if (url.searchParams.has('list-type')) {
      return void listing(root, url.searchParams).then((body) => response.writeHead(200, { 'Content-Type': 'application/xml' }).end(body));
    }
    createReadStream(join(root, decodeURIComponent(url.pathname.slice(BUCKET.length))))
      .on('error', () => response.writeHead(404).end())
      .pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  if (!process.env.E2E_RCLONE) return { url, stop: () => server.close() };

  await new Promise((resolve) => server.close(resolve));
  const args = ['serve', 's3', '--read-only', '--etag-hash', '', '--dir-cache-time', '0s', '--addr', `127.0.0.1:${port}`];
  const rclone = spawn(process.env.E2E_RCLONE, [...args, '--auth-key', `${accessKey},${secretKey}`, parent], { stdio: 'ignore' });
  return { url, stop: () => rclone.kill() };
}
