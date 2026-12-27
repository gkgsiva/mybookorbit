import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { MamAccount, MamTorrent } from "../../../packages/types/src/mam-download.ts";
import { FinalError, messageOf } from "./errors.ts";

const TIMEOUT_MS = 30_000;
const USER_AGENT = "bookorbit-mam-helper";
const EBOOKS = "14";
const ACCOUNT_TTL_MS = 60_000;
const MAX_RESULTS = 50;
const MAX_TORRENT_BYTES = 10 * 1024 * 1024;
const REFUSED =
  "MyAnonamouse refused the login of the helper. Create a new session on MyAnonamouse under Preferences, Security, for the address of your server, and put it in MAM_ID.";

type Row = Record<string, unknown>;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(value: unknown): string {
  return String(value ?? "")
    .replace(
      /&(?:#(\d{1,6})|#x([\da-f]{1,5})|(\w+));/gi,
      (whole, decimal?: string, hex?: string, name?: string) => {
        if (name) return NAMED[name] ?? whole;
        const code = decimal ? Number(decimal) : parseInt(hex!, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      },
    )
    .trim();
}

const flag = (value: unknown) => value === true || Number(value) > 0;

/** Bytes, or text such as "1.5 MiB". */
export function parseSize(value: unknown): number {
  const match = /^([\d.,]+)\s*([KMGT]?)i?B?$/i.exec(String(value ?? "").trim());
  if (!match) return 0;
  const power = ["", "K", "M", "G", "T"].indexOf(match[2]!.toUpperCase());
  return Math.round(Number(match[1]!.replace(/,/g, "")) * 1024 ** power) || 0;
}

/** Names from a field such as `{"12":"Frank Herbert"}`, which MyAnonamouse sends as JSON inside JSON. */
function related(value: unknown): unknown[] {
  if (typeof value !== "string" || !value) return [];
  try {
    return Object.values(JSON.parse(value) as object);
  } catch {
    return [];
  }
}

export function toTorrent(row: Row): MamTorrent {
  const [series] = related(row.series_info);
  const [seriesName, seriesNumber] = Array.isArray(series) ? series : [series];
  return {
    id: Number(row.id),
    title: decode(row.title ?? row.name),
    authors: related(row.author_info).map(decode),
    series: seriesName ? decode(`${seriesName}${seriesNumber ? ` #${seriesNumber}` : ""}`) : null,
    category: decode(row.catname),
    formats: String(row.filetype ?? "")
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean),
    sizeBytes: parseSize(row.size),
    language: String(row.lang_code ?? "").toUpperCase(),
    seeders: Number(row.seeders) || 0,
    freeleech: flag(row.free) || flag(row.personal_freeleech) || flag(row.fl_vip),
    vip: flag(row.vip),
    snatched: flag(row.my_snatched),
  };
}

const countOf = (value: unknown) =>
  value === undefined || value === null || !Number.isFinite(Number(value)) ? null : Number(value);

export function toAccount(answer: Row): MamAccount | null {
  if (!answer.username) return null;
  // The counts moved from the top level into snatch_summary in 2026.
  const summary = (answer.snatch_summary ?? answer) as { unsat?: { count?: unknown; limit?: unknown } };
  return {
    username: decode(answer.username),
    ratio: decode(answer.ratio),
    bonusPoints: Math.floor(countOf(answer.seedbonus) ?? 0),
    wedges: countOf(answer.wedges) ?? 0,
    unsatisfied: countOf(summary.unsat?.count),
    unsatisfiedLimit: countOf(summary.unsat?.limit),
  };
}

export class Mam {
  private readonly url: string;
  private readonly configured: string;
  private readonly cookieFile: string;
  private cookie: string | null = null;
  private known: { account: MamAccount; at: number } | null = null;

  constructor(url: string, mamId: string, dataDir: string) {
    this.url = url;
    this.configured = mamId;
    this.cookieFile = join(dataDir, "mam-cookie.json");
  }

  private async currentCookie(): Promise<string> {
    if (this.cookie) return this.cookie;
    try {
      const saved = JSON.parse(await readFile(this.cookieFile, "utf8")) as {
        configured?: string;
        current?: string;
      };
      if (saved.configured === this.configured && saved.current) return (this.cookie = saved.current);
    } catch {
      // Nothing saved yet, or not readable: start from the configured session.
    }
    return (this.cookie = this.configured);
  }

  /** MyAnonamouse replaces the cookie of a session now and then. */
  private async keepCookie(response: Response): Promise<void> {
    const next = response.headers
      .getSetCookie()
      .map((cookie) => /^mam_id=([^;]+)/.exec(cookie)?.[1])
      .find((value) => value && value !== "deleted");
    if (!next || next === this.cookie) return;
    this.cookie = next;
    await mkdir(join(this.cookieFile, ".."), { recursive: true });
    await writeFile(
      `${this.cookieFile}.new`,
      JSON.stringify({ configured: this.configured, current: next }),
      { mode: 0o600 },
    );
    await rename(`${this.cookieFile}.new`, this.cookieFile);
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    const cookie = await this.currentCookie();
    const response = await fetch(`${this.url}${path}`, {
      ...init,
      redirect: "manual",
      headers: { ...init.headers, Cookie: `mam_id=${cookie}`, "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // Signed-out visitors get a 403 or are sent to the login page.
    if (response.status === 403 || (response.status >= 300 && response.status < 400)) {
      if (cookie === this.configured) throw new FinalError(REFUSED);
      this.cookie = this.configured;
      return this.call(path, init);
    }
    if (!response.ok) throw new Error(`MyAnonamouse answered ${response.status}`);
    await this.keepCookie(response);
    return response;
  }

  async search(query: string): Promise<MamTorrent[]> {
    const response = await this.call("/tor/js/loadSearchJSONbasic.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        perpage: MAX_RESULTS,
        tor: {
          text: query,
          srchIn: ["title", "author", "series"],
          searchType: "all",
          searchIn: "torrents",
          main_cat: [EBOOKS],
          browseFlagsHideVsShow: "0",
          sortType: "default",
          startNumber: "0",
        },
      }),
    });
    let answer: { data?: Row[]; error?: string };
    try {
      answer = (await response.json()) as typeof answer;
    } catch {
      throw new FinalError(REFUSED);
    }
    if (Array.isArray(answer.data)) return answer.data.map(toTorrent).filter((torrent) => torrent.id > 0);
    if (answer.error && !/^nothing returned/i.test(answer.error))
      throw new FinalError(`MyAnonamouse said: ${decode(answer.error).slice(0, 200)}`);
    return [];
  }

  async account(): Promise<MamAccount | null> {
    if (this.known && Date.now() - this.known.at < ACCOUNT_TTL_MS) return this.known.account;
    const response = await this.call("/jsonLoad.php?snatch_summary");
    const account = toAccount((await response.json()) as Row);
    this.known = account && { account, at: Date.now() };
    return account;
  }

  /** Spends one freeleech wedge on a torrent. Never tried twice, because a lost answer may hide a spent wedge. */
  async useWedge(torrentId: number): Promise<void> {
    this.known = null;
    const timestamp = Date.now();
    let answer: { success?: unknown; error?: unknown };
    try {
      const query = new URLSearchParams({
        spendtype: "personalFL",
        torrentid: String(torrentId),
        timestamp: String(timestamp),
      });
      answer = (await (await this.call(`/json/bonusBuy.php/${timestamp}?${query}`)).json()) as typeof answer;
    } catch (error) {
      if (error instanceof FinalError) throw error;
      throw new FinalError(
        `It is not clear if the wedge was spent (${messageOf(error)}). Nothing was downloaded. Check your wedges on MyAnonamouse.`,
      );
    }
    if (answer.success !== true) {
      throw new FinalError(
        `The wedge could not be used: ${decode(answer.error).slice(0, 200) || "no reason given"}. Nothing was downloaded.`,
      );
    }
  }

  /** Tells MyAnonamouse the address this server has now. Returns its answer. */
  async reportAddress(url: string): Promise<string> {
    const response = await fetch(`${url}/json/dynamicSeedbox.php`, {
      headers: { Cookie: `mam_id=${await this.currentCookie()}`, "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await this.keepCookie(response);
    const answer = (await response.json().catch(() => ({}))) as { msg?: string };
    // 429 means that it changed less than an hour ago; the next round tries again.
    if (!response.ok && response.status !== 429)
      throw new Error(answer.msg ?? `MyAnonamouse answered ${response.status}`);
    return answer.msg ?? "no message";
  }

  async torrentFile(id: number): Promise<Buffer> {
    const response = await this.call(`/tor/download.php?tid=${id}`);
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > MAX_TORRENT_BYTES) throw new FinalError("The torrent file is too large");
    // A refusal, such as too many torrents still to seed, is a page rather than a torrent.
    if (data[0] !== 0x64) {
      const reason = decode(
        data
          .toString("utf8")
          .replace(/<(script|style)\b.*?<\/\1>/gis, " ")
          .replace(/<[^>]*>/g, " "),
      ).replace(/\s+/g, " ");
      throw new FinalError(
        `MyAnonamouse did not give the torrent: ${reason.slice(0, 200) || "empty answer"}`,
      );
    }
    return data;
  }
}
