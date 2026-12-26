/** IRC protocol helpers: line parsing, CTCP and DCC SEND offers. Pure functions, ported from the Library app's proto.py. */

export interface IrcMessage {
  prefix: string | null;
  nick: string | null;
  command: string;
  params: string[];
}

export const param = (msg: IrcMessage, i: number, fallback = '') => msg.params[i] ?? fallback;

/** Parses a raw IRC line; the trailing parameter (after " :") is the last param. */
export function parseLine(raw: string): IrcMessage | null {
  let rest = raw.replace(/[\r\n]+$/, '');
  if (!rest) return null;
  if (rest.startsWith('@')) rest = rest.slice(rest.indexOf(' ') + 1 || rest.length).trimStart();
  let prefix: string | null = null;
  let nick: string | null = null;
  if (rest.startsWith(':')) {
    const space = rest.indexOf(' ');
    prefix = space < 0 ? rest.slice(1) : rest.slice(1, space);
    rest = space < 0 ? '' : rest.slice(space + 1).trimStart();
    nick = prefix.split(/[!@]/, 1)[0] || null;
  }
  const space = rest.indexOf(' ');
  const command = (space < 0 ? rest : rest.slice(0, space)).toUpperCase();
  if (!command) return null;
  rest = space < 0 ? '' : rest.slice(space + 1).trimStart();
  const params: string[] = [];
  while (rest) {
    if (rest.startsWith(':')) {
      params.push(rest.slice(1));
      break;
    }
    const next = rest.indexOf(' ');
    params.push(next < 0 ? rest : rest.slice(0, next));
    rest = next < 0 ? '' : rest.slice(next + 1).trimStart();
  }
  return { prefix, nick, command, params };
}

/** The CTCP command and its arguments, when text is a CTCP message. */
export function parseCtcp(text: string): { command: string; args: string } | null {
  if (!text.startsWith('\x01')) return null;
  let body = text;
  while (body.startsWith('\x01')) body = body.slice(1);
  while (body.endsWith('\x01')) body = body.slice(0, -1);
  const match = /^(\S+)\s*([\s\S]*)$/.exec(body);
  return match ? { command: match[1]!.toUpperCase(), args: match[2] ?? '' } : null;
}

// eslint-disable-next-line no-control-regex
const FORMATTING = /\x03\d{1,2}(,\d{1,2})?|[\x02\x03\x0f\x16\x1d\x1f]/g;

/** Removes mIRC colour and formatting codes. */
export function stripFormatting(text: string): string {
  return text.replace(FORMATTING, '');
}

/** The address of a DCC offer as a connectable host, or null. */
export function dccHost(addr: string): string | null {
  if (/^\d+$/.test(addr)) {
    const n = Number(addr);
    if (n <= 0 || n > 0xffffffff) return null;
    return [24, 16, 8, 0].map((shift) => Math.floor(n / 2 ** shift) % 256).join('.');
  }
  if (/^[\d.]+$/.test(addr) || addr.includes(':')) return addr;
  return null;
}

export interface DccOffer {
  filename: string;
  addr: string;
  host: string | null;
  port: number;
  size: number;
  token: string | null;
  passive: boolean;
}

/** Parses the arguments of a CTCP "DCC" message into a SEND offer, or null. */
export function parseDccSend(args: string): DccOffer | null {
  const head = /^(\S+)\s+([\s\S]*)$/.exec(args ?? '');
  if (!head || head[1]!.toUpperCase() !== 'SEND') return null;
  const rest = head[2]!.trimEnd();
  let m: RegExpExecArray | null;
  let parts: string[] | null = null;
  if (rest.startsWith('"')) {
    m = /^"(.*?)"\s+(\S+)\s+(\d+)\s+(\d+)\s*(\d*)$/.exec(rest);
    if (m) parts = m.slice(1);
  } else {
    m = /^(.*?)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+)$/.exec(rest);
    if (m && m[3] === '0') parts = m.slice(1);
    else {
      m = /^(.*)\s+(\S+)\s+(\d+)\s+(\d+)$/.exec(rest);
      if (m) parts = [...m.slice(1), ''];
    }
  }
  if (!parts || !parts[0] || !parts[1]) return null;
  const port = Number(parts[2]);
  return {
    filename: parts[0],
    addr: parts[1],
    host: dccHost(parts[1]),
    port,
    size: Number(parts[3] || 0),
    token: parts[4] || null,
    passive: port === 0,
  };
}

/** A file name from a remote peer that is safe in a local folder. */
export function safeFilename(name: string): string {
  let out = (name ?? '').split(/[/\\]/).pop() ?? '';
  out = [...out].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 || '"<>|:*?'.includes(ch) ? '_' : ch)).join('');
  out = out.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
  if (out.length > 200) {
    const ext = /(\.\w+)$/.exec(out)?.[1] ?? '';
    out = out.slice(0, 200 - ext.length) + ext;
  }
  return out || 'download';
}
