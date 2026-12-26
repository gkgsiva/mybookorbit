import { createServer, type AddressInfo, type Server, type Socket } from 'net';

const LOCALHOST = 2130706433;
export const FAKE_IRC_BOOK = Buffer.from('PK fake epub body '.repeat(100));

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
export async function fakeIrc(
  servers: Server[],
  options: { searchReply?: 'results' | 'none'; book?: Buffer } = {},
): Promise<{ port: number; lines: string[] }> {
  const lines: string[] = [];
  const book = options.book ?? FAKE_IRC_BOOK;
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
        const port = await serveOnce(book, servers);
        send(`:BookBot!b@h PRIVMSG ${nick} :\x01DCC SEND "Brandon Sanderson - Mistborn.epub" ${LOCALHOST} ${port} ${book.length}\x01`);
      } else if (line.startsWith('QUIT')) socket.end();
    };
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, lines };
}
