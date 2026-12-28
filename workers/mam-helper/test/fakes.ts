import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { buffer } from "node:stream/consumers";

import { parseTorrent } from "../src/torrent.ts";

type Bencodable = number | string | Buffer | Bencodable[] | { [key: string]: Bencodable };

export function bencode(value: Bencodable): Buffer {
  if (typeof value === "number") return Buffer.from(`i${value}e`);
  if (typeof value === "string") return bencode(Buffer.from(value));
  if (Buffer.isBuffer(value)) return Buffer.concat([Buffer.from(`${value.length}:`), value]);
  if (Array.isArray(value)) return Buffer.concat([Buffer.from("l"), ...value.map(bencode), Buffer.from("e")]);
  const keys = Object.keys(value).sort();
  return Buffer.concat([
    Buffer.from("d"),
    ...keys.flatMap((key) => [bencode(key), bencode(value[key]!)]),
    Buffer.from("e"),
  ]);
}

/** A torrent holding these files in a folder, or the only one of them by itself when `folder` is null. */
export function makeTorrent(folder: string | null, files: Record<string, Buffer>): Buffer {
  const entries = Object.entries(files);
  const list = entries.map(([path, content]) => ({ length: content.length, path: path.split("/") }));
  const info: Bencodable =
    folder === null ? { name: entries[0]![0], length: entries[0]![1].length } : { name: folder, files: list };
  return bencode({
    announce: "http://tracker.test",
    info: { ...info, "piece length": 16384, pieces: Buffer.alloc(20, 0xff) },
  });
}

export interface Fake {
  url: string;
  close: () => void;
}

function listen(handler: RequestListener): Promise<Fake & { server: Server }> {
  const server = createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${port}`, close: () => void server.close() });
    });
  });
}

export interface FakeMam extends Fake {
  rows: Record<string, unknown>[];
  torrents: Map<number, Buffer>;
  searches: { tor: Record<string, unknown> }[];
  /** The cookie that is let in. */
  session: string;
  wedges: number;
  /** A cookie to hand out with the next answer. */
  rotateTo: string | null;
}

export async function fakeMam(session: string): Promise<FakeMam> {
  const mam: FakeMam = {
    url: "",
    close: () => undefined,
    rows: [],
    torrents: new Map(),
    searches: [],
    session,
    wedges: 2,
    rotateTo: null,
  };
  const answer: RequestListener = async (req, res) => {
    const body = await buffer(req);
    if (req.headers.cookie !== `mam_id=${mam.session}`)
      return void res.writeHead(403).end("Error, you are not signed in");
    if (mam.rotateTo) {
      res.setHeader("Set-Cookie", [`mam_id=${mam.rotateTo}; path=/; secure`]);
      mam.session = mam.rotateTo;
      mam.rotateTo = null;
    }
    const url = new URL(req.url!, mam.url);
    if (req.method === "POST" && url.pathname === "/tor/js/loadSearchJSONbasic.php") {
      mam.searches.push(JSON.parse(body.toString()));
      return void res.end(
        JSON.stringify(
          mam.rows.length
            ? { data: mam.rows, found: mam.rows.length }
            : { error: "Nothing returned, out of 0" },
        ),
      );
    }
    if (url.pathname === "/jsonLoad.php") {
      const snatch_summary = { unsat: { name: "unsatisfied", count: 4, limit: 50 } };
      return void res.end(
        JSON.stringify({
          username: "siva",
          ratio: "2.1",
          seedbonus: 1234.5,
          wedges: mam.wedges,
          snatch_summary,
        }),
      );
    }
    if (url.pathname.startsWith("/json/bonusBuy.php") && url.searchParams.get("spendtype") === "personalFL") {
      if (mam.wedges === 0)
        return void res.end(JSON.stringify({ success: false, error: "Not enough wedges" }));
      mam.wedges -= 1;
      return void res.end(JSON.stringify({ success: true }));
    }
    if (url.pathname === "/json/dynamicSeedbox.php")
      return void res.end(JSON.stringify({ Success: true, msg: "Completed" }));
    const torrent =
      url.pathname === "/tor/download.php"
        ? mam.torrents.get(Number(url.searchParams.get("tid")))
        : undefined;
    res.end(torrent ?? "<html><style>b{}</style><b>You have too many unsatisfied torrents</b></html>");
  };
  return Object.assign(mam, await listen((req, res) => void answer(req, res)));
}

interface FakeTorrent {
  hash: string;
  state: string;
  progress: number;
  category: string;
  files: string[];
}

export interface FakeQbittorrent extends Fake {
  torrents: Map<string, FakeTorrent>;
  /** Writes the files to disk and marks the torrent as seeding. */
  finish: (hash: string, contents: Buffer[]) => Promise<void>;
  logins: number;
}

export async function fakeQbittorrent(
  savePath: string,
  username: string,
  password: string,
): Promise<FakeQbittorrent> {
  const cookie = "QBT_SID_8080=abc";
  const qb: FakeQbittorrent = {
    url: "",
    close: () => undefined,
    torrents: new Map(),
    logins: 0,
    finish: async (hash, contents) => {
      const torrent = qb.torrents.get(hash)!;
      for (const [index, name] of torrent.files.entries()) {
        await mkdir(dirname(join(savePath, name)), { recursive: true });
        await writeFile(join(savePath, name), contents[index]!);
      }
      Object.assign(torrent, { state: "stalledUP", progress: 1 });
    },
  };
  const form = async (req: IncomingMessage) =>
    new Response(await buffer(req), { headers: { "Content-Type": req.headers["content-type"]! } }).formData();
  const answer: RequestListener = async (req, res) => {
    const url = new URL(req.url!, qb.url);
    const path = url.pathname.replace("/api/v2/", "");
    if (path === "auth/login") {
      const login = await form(req);
      if (login.get("username") !== username || login.get("password") !== password)
        return void res.writeHead(401).end("Unauthorized");
      qb.logins += 1;
      return void res.writeHead(204, { "Set-Cookie": `${cookie}; HttpOnly; path=/` }).end();
    }
    if (req.headers.cookie !== cookie) return void res.writeHead(403).end("Forbidden");
    if (path === "torrents/add") {
      const added = await form(req);
      const { hash, files } = parseTorrent(Buffer.from(await (added.get("torrents") as Blob).arrayBuffer()));
      const category = String(added.get("category"));
      qb.torrents.set(hash, {
        hash,
        state: "downloading",
        progress: 0.5,
        category,
        files: files.map((file) => file.path),
      });
      return void res.end("Ok.");
    }
    const torrent = qb.torrents.get(url.searchParams.get("hashes") ?? url.searchParams.get("hash") ?? "");
    if (path === "torrents/files")
      return void res.end(JSON.stringify(torrent?.files.map((name, index) => ({ index, name })) ?? []));
    res.end(
      JSON.stringify(torrent ? [{ ...torrent, files: undefined, num_complete: 7, save_path: savePath }] : []),
    );
  };
  return Object.assign(qb, await listen((req, res) => void answer(req, res)));
}
