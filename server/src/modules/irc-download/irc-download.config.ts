import { registerAs } from '@nestjs/config';
import { tmpdir } from 'os';
import { join } from 'path';

export interface IrcDownloadConfig {
  enabled: boolean;
  host: string;
  port: number;
  tls: boolean;
  nick: string;
  password: string;
  channel: string;
  searchCommand: string;
  preferredFormats: string[];
  blockedBots: string[];
  registerTimeoutMs: number;
  searchTimeoutMs: number;
  searchReplyTimeoutMs: number;
  searchGapMs: number;
  downloadTimeoutMs: number;
  queueWaitMs: number;
  stallTimeoutMs: number;
  idleTimeoutMs: number;
  tmpDir: string;
}

const seconds = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return (Number.isFinite(parsed) && parsed > 0 ? parsed : fallback) * 1000;
};

const words = (value: string | undefined) =>
  (value ?? '')
    .toLowerCase()
    .split(/[^\w.-]+/)
    .filter(Boolean);

/** Fork feature: downloading books from IRC book channels, as the Library app does. Defaults are IRCHighway #ebooks. */
export const ircDownloadConfig = registerAs('ircDownload', (): IrcDownloadConfig => {
  const tls = /^(1|true|yes|on)$/i.test(process.env.IRC_TLS ?? '');
  const port = Number(process.env.IRC_PORT);
  return {
    enabled: !/^(0|false|no|off)$/i.test(process.env.IRC_ENABLED ?? ''),
    host: process.env.IRC_HOST?.trim() || 'irc.irchighway.net',
    port: Number.isInteger(port) && port > 0 ? port : tls ? 6697 : 6667,
    tls,
    nick: process.env.IRC_NICK?.trim() || `bookorbit${Math.floor(1000 + Math.random() * 9000)}`,
    password: process.env.IRC_PASSWORD ?? '',
    channel: (process.env.IRC_CHANNEL ?? '#ebooks').split(',')[0]!.trim() || '#ebooks',
    searchCommand: process.env.IRC_SEARCH_CMD?.trim() || '@search',
    preferredFormats: words(process.env.IRC_PREFERRED_FORMATS ?? 'epub, azw3, mobi, pdf'),
    blockedBots: words(process.env.IRC_BLOCKED_BOTS),
    registerTimeoutMs: seconds(process.env.IRC_REGISTER_TIMEOUT, 90),
    searchTimeoutMs: seconds(process.env.IRC_SEARCH_TIMEOUT, 120),
    searchReplyTimeoutMs: seconds(process.env.IRC_SEARCH_REPLY_TIMEOUT, 45),
    searchGapMs: seconds(process.env.IRC_SEARCH_GAP, 12),
    downloadTimeoutMs: seconds(process.env.IRC_DOWNLOAD_TIMEOUT, 600),
    queueWaitMs: seconds(process.env.IRC_QUEUE_WAIT, 1800),
    stallTimeoutMs: seconds(process.env.IRC_STALL_TIMEOUT, 90),
    idleTimeoutMs: seconds(process.env.IRC_IDLE_TIMEOUT, 300),
    tmpDir: process.env.IRC_DOWNLOAD_DIR?.trim() || join(tmpdir(), 'bookorbit-irc'),
  };
});
