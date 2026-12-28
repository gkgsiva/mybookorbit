import { createHash } from "node:crypto";

import type { MamTorrentFile } from "../../../packages/types/src/mam-download.ts";
import { FinalError } from "./errors.ts";

type Value = number | Buffer | Value[] | Map<string, Value>;

export interface TorrentInfo {
  hash: string;
  /** In the order qBittorrent numbers them. */
  files: MamTorrentFile[];
}

/** Reads bencoded data and remembers which bytes the "info" dictionary takes up, because its hash names the torrent. */
class Reader {
  private readonly data: Buffer;
  private at = 0;
  info: Buffer | null = null;

  constructor(data: Buffer) {
    this.data = data;
  }

  private until(end: string): string {
    const stop = this.data.indexOf(end, this.at);
    if (stop < 0) throw new Error("unexpected end");
    const text = this.data.toString("latin1", this.at, stop);
    this.at = stop + 1;
    return text;
  }

  private integer(end: string): number {
    const text = this.until(end);
    if (!/^-?\d+$/.test(text)) throw new Error("bad number");
    return Number(text);
  }

  read(depth = 0): Value {
    if (depth > 20) throw new Error("nested too deeply");
    const type = String.fromCharCode(this.data[this.at] ?? 0);
    if (type === "i") {
      this.at += 1;
      return this.integer("e");
    }
    if (type === "l") {
      const list: Value[] = [];
      for (this.at += 1; this.data[this.at] !== 0x65;) list.push(this.read(depth + 1));
      this.at += 1;
      return list;
    }
    if (type === "d") {
      const map = new Map<string, Value>();
      for (this.at += 1; this.data[this.at] !== 0x65;) {
        const key = this.bytes().toString("utf8");
        const start = this.at;
        map.set(key, this.read(depth + 1));
        if (depth === 0 && key === "info") this.info = this.data.subarray(start, this.at);
      }
      this.at += 1;
      return map;
    }
    return this.bytes();
  }

  private bytes(): Buffer {
    const length = this.integer(":");
    if (length < 0 || this.at + length > this.data.length) throw new Error("unexpected end");
    this.at += length;
    return this.data.subarray(this.at - length, this.at);
  }
}

const text = (value: Value | undefined) => (Buffer.isBuffer(value) ? value.toString("utf8") : "");
const size = (value: Value | undefined) => (typeof value === "number" ? value : 0);

export function parseTorrent(data: Buffer): TorrentInfo {
  const reader = new Reader(data);
  let root: Value;
  try {
    root = reader.read();
  } catch {
    throw new FinalError("MyAnonamouse sent something that is not a torrent file");
  }
  const info = root instanceof Map ? root.get("info") : undefined;
  if (!(info instanceof Map) || !reader.info)
    throw new FinalError("MyAnonamouse sent something that is not a torrent file");
  const name = text(info.get("name.utf-8") ?? info.get("name"));
  const list = info.get("files");
  const files = Array.isArray(list)
    ? list.map((entry) => {
        const file = entry instanceof Map ? entry : new Map<string, Value>();
        const path = file.get("path.utf-8") ?? file.get("path");
        return {
          path: [name, ...(Array.isArray(path) ? path.map(text) : [])].join("/"),
          sizeBytes: size(file.get("length")),
        };
      })
    : [{ path: name, sizeBytes: size(info.get("length")) }];
  return { hash: createHash("sha1").update(reader.info).digest("hex"), files };
}

/** Best first. Audio is left out: an audiobook is a folder of large files, which this does not handle. */
const FORMATS = ["epub", "kepub", "azw3", "mobi", "azw", "fb2", "pdf", "cbz", "cbr", "cb7", "djvu"];

export const formatOf = (path: string) => /\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? "";

/** The files in the best format the torrent has. More than one means that they are different books. */
export function bestBookFiles(files: MamTorrentFile[]): MamTorrentFile[] {
  const best = FORMATS.find((format) => files.some((file) => formatOf(file.path) === format));
  return best ? files.filter((file) => formatOf(file.path) === best) : [];
}
