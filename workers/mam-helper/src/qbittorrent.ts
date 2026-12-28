import { FinalError } from "./errors.ts";

const TIMEOUT_MS = 30_000;
const FINISHED = new Set(["uploading", "stalledUP", "queuedUP", "forcedUP", "pausedUP", "stoppedUP"]);
const BROKEN = new Set(["error", "missingFiles"]);

interface TorrentEntry {
  state?: string;
  progress?: number;
  num_complete?: number;
  save_path?: string;
}

export interface TorrentStatus {
  finished: boolean;
  /** qBittorrent's own word for what is wrong, or null. */
  broken: string | null;
  percent: number;
  seeders: number;
  savePath: string;
}

export interface QbittorrentSettings {
  url: string;
  username: string;
  password: string;
  category: string;
}

export class Qbittorrent {
  private readonly settings: QbittorrentSettings;
  private cookie: string | null = null;

  constructor(settings: QbittorrentSettings) {
    this.settings = settings;
  }

  private send(path: string, init: RequestInit, cookie = ""): Promise<Response> {
    const { url } = this.settings;
    return fetch(`${url}/api/v2/${path}`, {
      ...init,
      headers: { Referer: url, ...(cookie ? { Cookie: cookie } : {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  private async login(): Promise<string> {
    const { username, password } = this.settings;
    const response = await this.send("auth/login", {
      method: "POST",
      body: new URLSearchParams({ username, password }),
    });
    const body = (await response.text()).trim();
    if (response.status === 403) throw new Error(`qBittorrent refused the login: ${body.slice(0, 200)}`);
    // Older versions answer a wrong password with 200 "Fails.", newer ones with 401.
    if (response.status === 401 || /^fail/i.test(body))
      throw new FinalError("qBittorrent refused the user name or password of the helper");
    if (!response.ok) throw new Error(`qBittorrent answered ${response.status} to the login`);
    // The cookie is SID, or QBT_SID_<port> since 5.2. Without one, this network needs no login.
    const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]!);
    return cookies.find((cookie) => /^(SID|QBT_SID_\d+)=/.test(cookie)) ?? "";
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await this.send(path, init, (this.cookie ??= await this.login()));
    if (response.status !== 403) return response;
    this.cookie = await this.login();
    return this.send(path, init, this.cookie);
  }

  private async json<T>(path: string): Promise<T> {
    const response = await this.call(path);
    if (!response.ok) throw new Error(`qBittorrent answered ${response.status}`);
    return (await response.json()) as T;
  }

  /** Adds a torrent that it does not have yet. */
  async add(torrent: Buffer, hash: string): Promise<void> {
    const form = new FormData();
    form.append("torrents", new Blob([new Uint8Array(torrent)]), `${hash}.torrent`);
    form.append("category", this.settings.category);
    form.append("tags", "bookorbit");
    const response = await this.call("torrents/add", { method: "POST", body: form });
    const body = (await response.text()).trim();
    if (!response.ok || /^fail/i.test(body))
      throw new FinalError(`qBittorrent did not take the torrent (${response.status} ${body.slice(0, 100)})`);
  }

  async status(hash: string): Promise<TorrentStatus | null> {
    const [entry] = await this.json<TorrentEntry[]>(`torrents/info?hashes=${hash}`);
    if (!entry) return null;
    const state = entry.state ?? "";
    return {
      finished: FINISHED.has(state),
      broken: BROKEN.has(state) ? state : null,
      percent: Math.floor((entry.progress ?? 0) * 100),
      seeders: Math.max(0, entry.num_complete ?? 0),
      savePath: entry.save_path ?? "",
    };
  }

  /** Where the file with this number is, below the save path. */
  async fileName(hash: string, index: number): Promise<string | null> {
    const files = await this.json<{ index?: number; name: string }[]>(`torrents/files?hash=${hash}`);
    return (files.find((file) => file.index === index) ?? files[index])?.name ?? null;
  }
}
