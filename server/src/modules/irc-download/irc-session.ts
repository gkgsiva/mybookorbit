import { Logger } from '@nestjs/common';
import { connect as netConnect, type Socket } from 'net';
import { connect as tlsConnect } from 'tls';

import type { IrcDownloadConfig } from './irc-download.config';
import { param, parseCtcp, parseDccSend, parseLine, safeFilename, stripFormatting, type DccOffer, type IrcMessage } from './irc-proto';
import { toText } from './irc-results';

export type IrcEvent =
  | { kind: 'msg'; nick: string; text: string }
  | { kind: 'dcc'; nick: string; offer: DccOffer }
  | { kind: 'left'; nick: string }
  | { kind: 'disconnected'; error: string };

/** A running search or download that wants the events meant for it. */
export interface IrcListener {
  kind: 'search' | 'download';
  /** A download listens to the bot it asked, and to a file sent under the name it asked for. */
  bot?: string;
  fileName?: string;
  push(event: IrcEvent): void;
}

const KEEPALIVE_MS = 120_000;
const KEEPALIVE_WAIT_MS = 45_000;
const JOIN_SETTLE_MS = 3000;
const NAMES_WAIT_MS = 5000;
const JOIN_ERRORS = new Set(['403', '405', '471', '473', '474', '475', '477', '489']);

export class IrcSessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IrcSessionError';
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One IRC connection to the book channel: registers, joins, answers PINGs, keeps the channel's user
 * list (to know whether a bot is online) and routes private messages and DCC offers to the running
 * jobs. Ported from the Library app's IrcSession.
 */
export class IrcSession {
  private readonly logger = new Logger('IrcSession');
  private socket: Socket | null = null;
  private buffer = Buffer.alloc(0);
  private listeners: IrcListener[] = [];
  private namesNew: Set<string> | null = null;
  private nickTries = 0;
  private pinged = false;
  private joinedAt = 0;
  private onJoined: (() => void) | null = null;
  private onNames: (() => void) | null = null;

  alive = false;
  joined = false;
  nick: string;
  names: Set<string> | null = null;
  fatal: string | null = null;

  constructor(private readonly cfg: IrcDownloadConfig) {
    this.nick = cfg.nick;
  }

  get ready(): boolean {
    return this.alive && this.joined && !this.fatal;
  }

  /** Connects, registers and joins the channel, then waits briefly for its user list. */
  async connect(): Promise<void> {
    const cfg = this.cfg;
    this.fatal = null;
    this.names = null;
    this.namesNew = null;
    this.joined = false;
    this.nick = cfg.nick;
    this.nickTries = 0;
    this.buffer = Buffer.alloc(0);
    const joined = new Promise<void>((resolve) => (this.onJoined = resolve));
    const names = new Promise<void>((resolve) => (this.onNames = resolve));

    await new Promise<void>((resolve, reject) => {
      const fail = (err: Error) => reject(new IrcSessionError(`Cannot connect to ${cfg.host}:${cfg.port}: ${err.message}`));
      // Book networks often use self-signed certificates, as the Library app allows.
      const socket = cfg.tls
        ? tlsConnect({ host: cfg.host, port: cfg.port, rejectUnauthorized: false, timeout: 30_000 }, () => resolve())
        : netConnect({ host: cfg.host, port: cfg.port, timeout: 30_000 }, () => resolve());
      socket.once('error', fail);
      socket.once('timeout', () => fail(new Error('timed out')));
      socket.once(cfg.tls ? 'secureConnect' : 'connect', () => {
        socket.off('error', fail);
        socket.removeAllListeners('timeout');
        this.attachSocket(socket);
      });
    });

    if (cfg.password) this.send(`PASS ${cfg.password}`);
    this.send(`NICK ${this.nick}`);
    this.send(`USER ${this.nick} 0 * :BookOrbit book search`);

    const timedOut = await Promise.race([joined.then(() => false), sleep(cfg.registerTimeoutMs).then(() => true)]);
    if (timedOut || !this.alive || this.fatal) {
      const reason = this.fatal ?? 'Timed out connecting to IRC.';
      this.close();
      throw new IrcSessionError(reason);
    }
    const settle = this.joinedAt + JOIN_SETTLE_MS - Date.now();
    if (settle > 0) await sleep(settle);
    await Promise.race([names, sleep(NAMES_WAIT_MS)]);
    if (!this.alive) throw new IrcSessionError(this.fatal ?? 'Disconnected from IRC.');
  }

  private attachSocket(socket: Socket): void {
    this.socket = socket;
    this.alive = true;
    this.pinged = false;
    socket.setKeepAlive(true);
    socket.setTimeout(KEEPALIVE_MS);
    socket.on('data', (data: Buffer) => this.onData(socket, data));
    socket.on('timeout', () => {
      if (this.socket !== socket) return;
      if (this.pinged) {
        this.disconnected(socket, 'no answer from the server (connection lost)');
        return;
      }
      this.pinged = true;
      socket.setTimeout(KEEPALIVE_WAIT_MS);
      this.send('PING :keepalive');
    });
    socket.on('error', (err) => this.disconnected(socket, err.message));
    socket.on('close', () => this.disconnected(socket, 'connection closed'));
  }

  private onData(socket: Socket, data: Buffer): void {
    if (this.socket !== socket) return;
    if (this.pinged) {
      this.pinged = false;
      socket.setTimeout(KEEPALIVE_MS);
    }
    this.buffer = Buffer.concat([this.buffer, data]);
    let at: number;
    while ((at = this.buffer.indexOf(0x0a)) >= 0) {
      const raw = this.buffer.subarray(0, at);
      this.buffer = this.buffer.subarray(at + 1);
      this.handleLine(toText(raw));
    }
  }

  send(line: string): void {
    const socket = this.socket;
    if (!socket || !this.alive) return;
    const data = Buffer.from(line.replace(/[\r\n]/g, ' '), 'utf8').subarray(0, 510);
    socket.write(Buffer.concat([data, Buffer.from('\r\n')]));
  }

  close(reason = 'bye'): void {
    const socket = this.socket;
    if (socket && this.alive) this.send(`QUIT :${reason}`);
    this.alive = false;
    this.joined = false;
    this.socket = null;
    socket?.end();
    socket?.destroy();
    this.onJoined?.();
  }

  /** True or false, or null while the channel's user list is unknown. */
  botOnline(nick: string): boolean | null {
    if (!this.names || !nick) return null;
    return this.names.has(nick.toLowerCase());
  }

  attach(listener: IrcListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  detach(listener: IrcListener): void {
    this.listeners = this.listeners.filter((l) => l !== listener);
  }

  private disconnected(socket: Socket, error: string): void {
    if (this.socket !== socket || !this.alive) return;
    this.logger.log(`[irc.session] [end] host=${this.cfg.host} - disconnected: ${error}`);
    this.alive = false;
    this.joined = false;
    this.fatal ??= `Disconnected from IRC: ${error}`;
    this.socket = null;
    socket.destroy();
    this.onJoined?.();
    this.emit({ kind: 'disconnected', error });
  }

  private targets(event: IrcEvent): IrcListener[] {
    if (event.kind === 'disconnected') return [...this.listeners];
    const nick = event.nick.toLowerCase();
    const downloads = this.listeners.filter((l) => l.kind === 'download');
    const own = downloads.find((l) => l.bot?.toLowerCase() === nick);
    if (own) return [own];
    if (event.kind === 'dcc') {
      const name = safeFilename(event.offer.filename).toLowerCase();
      const named = downloads.find((l) => l.fileName && safeFilename(l.fileName).toLowerCase() === name);
      if (named) return [named];
    }
    if (event.kind === 'left') return [];
    return this.listeners.filter((l) => l.kind === 'search');
  }

  private emit(event: IrcEvent): void {
    for (const listener of this.targets(event)) listener.push(event);
  }

  private handleLine(line: string): void {
    const msg = parseLine(line.replace(/\r$/, ''));
    if (!msg) return;
    const cmd = msg.command;
    const chan = this.cfg.channel.toLowerCase();
    const me = this.nick.toLowerCase();
    if (cmd === 'PING') this.send(`PONG :${param(msg, 0)}`);
    else if (cmd === '001') {
      this.nick = param(msg, 0) || this.nick;
      this.send(`JOIN ${this.cfg.channel}`);
    } else if ((cmd === '432' || cmd === '433' || cmd === '436') && !this.joined) {
      this.nickTries += 1;
      if (this.nickTries > 5) {
        this.fatal = `Nickname ${this.cfg.nick} is not available.`;
        this.close();
        return;
      }
      const base = cmd === '432' ? 'bookorbit' : this.cfg.nick;
      this.nick = `${base.slice(0, 12)}${Math.floor(100 + Math.random() * 900)}`;
      this.send(`NICK ${this.nick}`);
    } else if (cmd === '353') {
      if (param(msg, 2).toLowerCase() === chan) {
        this.namesNew ??= new Set();
        for (const n of param(msg, 3).split(/\s+/).filter(Boolean)) this.namesNew.add(n.replace(/^[~&@%+]+/, '').toLowerCase());
      }
    } else if (cmd === '366') {
      if (this.namesNew) this.names = this.namesNew;
      this.namesNew = null;
      this.onNames?.();
    } else if (cmd === 'NICK' && msg.nick) {
      if (msg.nick.toLowerCase() === me) this.nick = param(msg, 0);
      else if (this.names?.delete(msg.nick.toLowerCase())) this.names.add(param(msg, 0).toLowerCase());
    } else if (cmd === 'JOIN' && msg.nick && param(msg, 0).toLowerCase() === chan) {
      if (msg.nick.toLowerCase() === me) {
        this.joinedAt = Date.now();
        this.joined = true;
        this.onJoined?.();
      } else this.names?.add(msg.nick.toLowerCase());
    } else if ((cmd === 'PART' || cmd === 'QUIT') && msg.nick) {
      if (cmd === 'QUIT' || param(msg, 0).toLowerCase() === chan) this.userLeft(msg.nick);
    } else if (JOIN_ERRORS.has(cmd) && !this.joined) {
      this.fatal = `Cannot join ${this.cfg.channel}: ${msg.params.at(-1) ?? cmd}`;
      this.close();
    } else if (cmd === 'KICK' && msg.params.length > 1) {
      if (param(msg, 1).toLowerCase() === me) {
        this.fatal = `Kicked from ${this.cfg.channel}: ${param(msg, 2)}`;
        this.close();
        this.emit({ kind: 'disconnected', error: this.fatal });
      } else this.userLeft(param(msg, 1));
    } else if (cmd === 'ERROR') {
      if (this.socket) this.disconnected(this.socket, param(msg, 0, 'server error'));
    } else if (cmd === 'PRIVMSG' || cmd === 'NOTICE') this.handleMessage(msg);
  }

  private userLeft(nick: string): void {
    this.names?.delete(nick.toLowerCase());
    this.emit({ kind: 'left', nick });
  }

  private handleMessage(msg: IrcMessage): void {
    const target = param(msg, 0);
    const text = param(msg, 1);
    if (target.toLowerCase() !== this.nick.toLowerCase() || !msg.nick || !(msg.prefix ?? '').includes('!')) return;
    const ctcp = parseCtcp(text);
    if (ctcp) {
      if (msg.command !== 'PRIVMSG') return;
      if (ctcp.command === 'VERSION') this.send(`NOTICE ${msg.nick} :\x01VERSION BookOrbit book search\x01`);
      else if (ctcp.command === 'PING') this.send(`NOTICE ${msg.nick} :\x01PING ${ctcp.args}\x01`);
      else if (ctcp.command === 'DCC') {
        const offer = parseDccSend(ctcp.args);
        if (offer) this.emit({ kind: 'dcc', nick: msg.nick, offer });
      }
      return;
    }
    this.emit({ kind: 'msg', nick: msg.nick, text: stripFormatting(text) });
  }
}
