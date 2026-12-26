import { mkdtemp, readFile, rm } from 'fs/promises';
import type { Server } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FAKE_IRC_BOOK as BOOK, fakeIrc } from '../../../test/e2e/irc/fake-irc';
import type { IrcDownloadConfig } from './irc-download.config';
import { IrcDownloadService } from './irc-download.service';

function config(port: number, tmpDir: string): IrcDownloadConfig {
  return {
    enabled: true,
    host: '127.0.0.1',
    port,
    tls: false,
    nick: 'tester',
    password: '',
    channel: '#ebooks',
    searchCommand: '@search',
    preferredFormats: ['epub', 'pdf'],
    blockedBots: [],
    registerTimeoutMs: 5000,
    searchTimeoutMs: 5000,
    searchReplyTimeoutMs: 3000,
    searchGapMs: 1,
    downloadTimeoutMs: 5000,
    queueWaitMs: 10_000,
    stallTimeoutMs: 3000,
    idleTimeoutMs: 60_000,
    tmpDir,
  };
}

async function until<T>(read: () => T, done: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (done(value)) return value;
    if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('IrcDownloadService against a fake IRC network', () => {
  const servers: Server[] = [];
  let tmpDir: string;
  let service: IrcDownloadService | null = null;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'irc-test-'));
  });

  afterEach(async () => {
    service?.onModuleDestroy();
    service = null;
    for (const server of servers.splice(0)) server.close();
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('searches, ranks the results for the book and downloads the pick', async () => {
    const irc = await fakeIrc(servers);
    service = new IrcDownloadService(config(irc.port, tmpDir));
    const book = { title: 'Mistborn', authors: ['Brandon Sanderson'], matchOf: (e: { title: string }) => (e.title.includes('Mistborn') ? 10 : null) };
    const started = service.search('Brandon Sanderson Mistborn', 7, 'book:1', book);
    expect(started.state).toBe('queued');

    const search = await until(
      () => service!.get(started.id, 7),
      (job) => job.state === 'done' || job.state === 'error',
    );
    expect(search.error).toBeNull();
    expect(search.results?.map((r) => r.ext)).toEqual(['epub', 'pdf']);
    expect(search.bestSure).toBe(true);
    expect(irc.lines).toContain('PRIVMSG #ebooks :@search Brandon Sanderson Mistborn');
    expect(() => service!.get(started.id, 8)).toThrow('Not your IRC job');

    let delivered: Buffer | null = null;
    const download = service.download(started.id, search.best!, 7, 'book:1', async (path, name) => {
      expect(name).toBe('Brandon Sanderson - Mistborn.epub');
      delivered = await readFile(path);
    });
    const finished = await until(
      () => service!.get(download.id, 7),
      (job) => job.state === 'done' || job.state === 'error',
    );
    expect(finished.error).toBeNull();
    expect(finished.received).toBe(BOOK.length);
    expect(delivered).toEqual(BOOK);
    expect(irc.lines).toContain('PRIVMSG #ebooks :!BookBot Brandon Sanderson - Mistborn.epub');
  });

  it('tries other wordings when nothing is found', async () => {
    const irc = await fakeIrc(servers, { searchReply: 'none' });
    service = new IrcDownloadService(config(irc.port, tmpDir));
    const book = { title: 'Mistborn: The Final Empire', authors: ['Brandon Sanderson'], matchOf: () => 10 };
    const started = service.search('Brandon Sanderson Mistborn The Final Empire', 7, 'book:1', book);
    const job = await until(
      () => service!.get(started.id, 7),
      (j) => j.state === 'done' || j.state === 'error',
    );
    expect(job.state).toBe('done');
    expect(job.results).toEqual([]);
    expect(irc.lines.filter((l) => l.includes('@search'))).toEqual([
      'PRIVMSG #ebooks :@search Brandon Sanderson Mistborn The Final Empire',
      'PRIVMSG #ebooks :@search Sanderson Mistborn',
      'PRIVMSG #ebooks :@search Mistborn',
    ]);
  });
});
