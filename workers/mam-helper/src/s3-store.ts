import { openAsBlob } from "node:fs";
import { AwsClient } from "aws4fetch";

import type { Store, StoredEntry } from "./store.ts";

export interface S3Settings {
  bucket: string;
  region: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 30 * 60_000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function tag(xml: string, name: string): string | null {
  const text = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
  return text === undefined
    ? null
    : text.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity: string) => ENTITIES[entity]!);
}

export class S3Store implements Store {
  private readonly client: AwsClient;
  private readonly root: string;
  private readonly folder: string;

  constructor(settings: S3Settings, folder: string) {
    const { accessKeyId, secretAccessKey, region } = settings;
    this.client = new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3", retries: 2 });
    this.root = `${settings.endpoint}/${settings.bucket}`;
    this.folder = folder;
  }

  private async send(
    what: string,
    url: string,
    init: RequestInit & { method: string },
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Response> {
    const response = await this.client.fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (response.ok || (response.status === 404 && init.method !== "PUT")) return response;
    const body = await response.text();
    throw new Error(`S3 answered ${response.status} ${tag(body, "Code") ?? ""} to ${what}`);
  }

  private url(name: string): string {
    return `${this.root}/${(this.folder + name).split("/").map(encodeURIComponent).join("/")}`;
  }

  async read(name: string): Promise<string | null> {
    const response = await this.send(`reading ${name}`, this.url(name), { method: "GET" });
    const body = await response.text();
    if (response.ok) return body;
    if (tag(body, "Code") === "NoSuchBucket") throw new Error("The S3 bucket does not exist");
    return null;
  }

  async write(name: string, text: string): Promise<void> {
    await this.send(`writing ${name}`, this.url(name), { method: "PUT", body: text });
  }

  async upload(name: string, localPath: string): Promise<void> {
    // A blob backed by the file is read while it is sent, and tells S3 its size up front.
    await this.send(
      `copying ${name}`,
      this.url(name),
      { method: "PUT", body: await openAsBlob(localPath) },
      UPLOAD_TIMEOUT_MS,
    );
  }

  async remove(name: string): Promise<void> {
    await this.send(`removing ${name}`, this.url(name), { method: "DELETE" });
  }

  async list(prefix: string): Promise<StoredEntry[]> {
    const entries: StoredEntry[] = [];
    let token: string | null = null;
    do {
      const query = new URLSearchParams({ "list-type": "2", prefix: this.folder + prefix });
      if (token) query.set("continuation-token", token);
      const xml: string = await (
        await this.send("listing its folder", `${this.root}?${query}`, { method: "GET" })
      ).text();
      for (const [, item] of xml.matchAll(/<Contents>(.*?)<\/Contents>/gs)) {
        const key = tag(item!, "Key");
        if (key)
          entries.push({
            name: key.slice(this.folder.length),
            modifiedAt: Date.parse(tag(item!, "LastModified") ?? "") || 0,
          });
      }
      token = tag(xml, "NextContinuationToken");
    } while (token);
    return entries;
  }
}
