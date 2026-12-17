import { mkdtemp, readFile, rm } from 'fs/promises';
import { createServer, type AddressInfo, type Server, type Socket } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { IrcDownloadConfig } from './irc-download.config';
import { IrcDownloadService } from './irc-download.service';

const LOCALHOST = 2130706433;
const BOOK = Buffer.from('PK fake epub body '.repeat(100));

/** Serves one file over DCC on a free port and returns the port. */
async function serveOnce(data: Buffer, servers: Server[]): Promise<number> {
  const server = createServer((socket) => {
    socket.on('error', () => undefined);
    socket.end(data);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

/** A tiny IRC network with a search bot and a book bot in #ebooks. */
async function fakeIrc(servers: Server[], options: { searchReply?: 'results' | 'none' } = {}): Promise<{ port: number; lines: string[] }> {
  const lines: string[] = [];
  const server = createServer((socket: Socket) => {
    let nick = 'me';
    let buffer = '';
    const send = (line: string) => socket.write(`${line}\r\n`);
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      let at: number;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).replace(/\r$/, '');
        buffer = buffer.slice(at + 1);
        lines.push(line);
        void handle(line);
      }
    });
    const handle = async (line: string) => {
      if (line.startsWith('NICK ')) nick = line.slice(5);
      else if (line.startsWith('USER ')) send(`:irc.test 001 ${nick} :Welcome`);
      else if (line.startsWith('JOIN ')) {
        send(`:${nick}!u@h JOIN #ebooks`);
        send(`:irc.test 353 ${nick} = #ebooks :${nick} @Search +BookBot`);
        send(`:irc.test 366 ${nick} #ebooks :End`);
      } else if (line.startsWith('PRIVMSG #ebooks :@search ')) {
        if (options.searchReply === 'none') {
          send(`:Search!s@h NOTICE ${nick} :Sorry, your search returned no matches`);
          return;
        }
        const results = Buffer.from(
          [
            '!BookBot Brandon Sanderson - Mistborn.epub ::INFO:: 1.2MB',
            '!BookBot Brandon Sanderson - Mistborn.pdf ::INFO:: 3MB',
            '!BookBot Someone Else - Other.epub ::INFO:: 1MB',
          ].join('\n'),
        );
        const port = await serveOnce(results, servers);
        send(`:Search!s@h PRIVMSG ${nick} :\x01DCC SEND results.txt ${LOCALHOST} ${port} ${results.length}\x01`);
      } else if (line.startsWith('PRIVMSG #ebooks :!BookBot ')) {
        send(`:BookBot!b@h NOTICE ${nick} :Request accepted, you are 1 in queue`);
        const port = await serveOnce(BOOK, servers);
        send(`:BookBot!b@h PRIVMSG ${nick} :\x01DCC SEND "Brandon Sanderson - Mistborn.epub" ${LOCALHOST} ${port} ${BOOK.length}\x01`);
      } else if (line.startsWith('QUIT')) socket.end();
    };
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, lines };
}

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
