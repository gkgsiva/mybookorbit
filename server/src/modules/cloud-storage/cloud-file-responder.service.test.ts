import { mkdtemp, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { Readable } from 'stream';
import { describe, expect, it, vi } from 'vitest';

import type { BookFileSyncService } from './book-file-sync.service';
import { CloudFileResponder } from './cloud-file-responder.service';
import type { LocalCacheService } from './local-cache.service';

const object = {
  bookFileId: 5,
  objectKey: 'books/1/x/a.epub',
  sizeBytes: 1000,
  sourceMtimeMs: 1_700_000_000_000,
  sha256: 'abc',
  etag: 'e',
  contentType: 'application/epub+zip',
  uploadedAt: new Date(),
};

function makeReply(headers: Record<string, string> = {}) {
  const sent: { status: number; body?: unknown; headers: Record<string, unknown>; redirect?: string } = { status: 200, headers: { ...headers } };
  const reply = {
    getHeader: (name: string) => sent.headers[name.toLowerCase()],
    header: vi.fn((name: string, value: unknown) => {
      sent.headers[name.toLowerCase()] = value;
      return reply;
    }),
    status: vi.fn((code: number) => {
      sent.status = code;
      return reply;
    }),
    send: vi.fn((body?: unknown) => {
      sent.body = body;
      return reply;
    }),
    redirect: vi.fn((url: string) => {
      sent.redirect = url;
      return reply;
    }),
  };
  return { reply, sent };
}

function makeResponder(found = object) {
  const bookFiles = {
    findObject: vi.fn().mockResolvedValue(found),
    presignDownload: vi.fn().mockResolvedValue('https://s3.example/signed'),
    openStream: vi.fn().mockResolvedValue(Readable.from(['x'])),
  };
  const cache = { touch: vi.fn() };
  const responder = new CloudFileResponder(bookFiles as unknown as BookFileSyncService, cache as unknown as LocalCacheService);
  return { responder, bookFiles, cache };
}

const target = { id: 5, path: '/nonexistent/a.epub', size: 1000, mtimeMs: 0 };

describe('CloudFileResponder', () => {
  it('falls back to the local file when the book file has no object', async () => {
    const { responder } = makeResponder(null as never);
    const { reply } = makeReply();
    await expect(responder.respond(reply as never, target, {})).resolves.toBe(false);
  });

  it('falls back to the local file when a full local copy exists', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'responder-'));
    const path = join(dir, 'a.epub');
    await writeFile(path, Buffer.alloc(1000));
    const { responder, cache } = makeResponder();
    const { reply } = makeReply();
    await expect(responder.respond(reply as never, { ...target, path }, {})).resolves.toBe(false);
    expect(cache.touch).toHaveBeenCalledWith(path);
  });

  it('redirects downloads to a pre-signed URL', async () => {
    const { responder, bookFiles } = makeResponder();
    const { reply, sent } = makeReply({ 'content-disposition': 'attachment; filename="a.epub"', 'content-type': 'application/epub+zip' });
    await expect(responder.respond(reply as never, target, {})).resolves.toBe(true);
    expect(sent.redirect).toBe('https://s3.example/signed');
    expect(bookFiles.presignDownload).toHaveBeenCalledWith(object, 'attachment; filename="a.epub"', 'application/epub+zip');
  });

  it('proxies the requested byte range for reader streams', async () => {
    const { responder, bookFiles } = makeResponder();
    const { reply, sent } = makeReply({ 'content-disposition': 'inline; filename="a.epub"' });
    await expect(responder.respond(reply as never, target, { range: 'bytes=10-19' })).resolves.toBe(true);
    expect(sent.status).toBe(206);
    expect(sent.headers['content-range']).toBe('bytes 10-19/1000');
    expect(bookFiles.openStream).toHaveBeenCalledWith(object, { start: 10, end: 19 });
  });

  it('answers ranges past the end with 416', async () => {
    const { responder } = makeResponder();
    const { reply, sent } = makeReply();
    await responder.respond(reply as never, target, { range: 'bytes=5000-6000' });
    expect(sent.status).toBe(416);
  });
});
