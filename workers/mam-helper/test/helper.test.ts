import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import type {
  MamDownloadAnswer,
  MamRequest,
  MamSearchAnswer,
} from "../../../packages/types/src/mam-download.ts";
import { Helper } from "../src/helper.ts";
import { Mam } from "../src/mam.ts";
import { Qbittorrent } from "../src/qbittorrent.ts";
import type { Store, StoredEntry } from "../src/store.ts";
import { parseTorrent } from "../src/torrent.ts";
import { fakeMam, fakeQbittorrent, makeTorrent, type FakeMam, type FakeQbittorrent } from "./fakes.ts";

class MemoryStore implements Store {
  readonly entries = new Map<string, { data: Buffer; modifiedAt: number }>();
  reads = 0;
  broken = false;
  now = Date.now();

  private check(): void {
    if (this.broken) throw new Error("S3 answered 503");
  }
  async read(name: string): Promise<string | null> {
    this.reads += 1;
    return this.entries.get(name)?.data.toString() ?? null;
  }
  async write(name: string, text: string): Promise<void> {
    this.check();
    this.entries.set(name, { data: Buffer.from(text), modifiedAt: this.now });
  }
  async upload(name: string, path: string): Promise<void> {
    this.check();
    this.entries.set(name, { data: await readFile(path), modifiedAt: this.now });
  }
  async remove(name: string): Promise<void> {
    this.entries.delete(name);
  }
  async list(prefix: string): Promise<StoredEntry[]> {
    return [...this.entries]
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, { modifiedAt }]) => ({ name, modifiedAt }));
  }
}

const EPUB = Buffer.from("epub bytes");

describe("Helper", () => {
  let dir: string;
  let store: MemoryStore;
  let mam: FakeMam;
  let qb: FakeQbittorrent;
  let helper: Helper;
  let settled: number;

  const start = () =>
    new Helper({
      store,
      mam: new Mam(mam.url, "first", join(dir, "data")),
      qbittorrent: new Qbittorrent({ url: qb.url, username: "siva", password: "pw", category: "books" }),
      onSettled: () => (settled += 1),
      now: () => store.now,
    });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mam-helper-"));
    store = new MemoryStore();
    mam = await fakeMam("first");
    qb = await fakeQbittorrent(join(dir, "downloads"), "siva", "pw");
    settled = 0;
    helper = start();
  });

  afterEach(async () => {
    mam.close();
    qb.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function request(body: MamRequest): Promise<void> {
    await store.write(`requests/${body.id}.json`, JSON.stringify(body));
    await store.write("ring", String(Math.random()));
  }

  /** Rounds five seconds apart until the answer is as wanted. */
  async function until<T>(id: string, wanted: (answer: T) => boolean, stepMs = 5_000): Promise<T> {
    let answer: T | null = null;
    for (let round = 0; round < 100; round += 1) {
      await helper.tick();
      await new Promise((resolve) => setTimeout(resolve, 10));
      const text = await store.read(`answers/${id}.json`);
      answer = text ? (JSON.parse(text) as T) : null;
      if (answer && wanted(answer)) return answer;
      store.now += stepMs;
    }
    throw new Error(`Still ${JSON.stringify(answer)}`);
  }

  const inState = (id: string, state: string) =>
    until<MamDownloadAnswer>(id, (answer) => answer.state === state);
  const download = (id: string, torrentId: number, file: string | null = null, wedge = false) =>
    request({ kind: "download", id, torrentId, file, wedge });

  it("answers a search once and takes the request away", async () => {
    mam.rows = [
      {
        id: 5,
        title: "Dune &amp; more",
        author_info: '{"1":"Frank Herbert"}',
        filetype: "epub",
        size: "1.5 MiB",
        seeders: 3,
      },
    ];
    await request({ kind: "search", id: "s1", query: "dune" });
    const answer = await until<MamSearchAnswer>("s1", () => true);
    assert.equal(answer.torrents[0]!.title, "Dune & more");
    assert.deepEqual(answer.account, {
      username: "siva",
      ratio: "2.1",
      bonusPoints: 1234,
      wedges: 2,
      unsatisfied: 4,
      unsatisfiedLimit: 50,
    });
    await helper.tick();
    assert.equal(mam.searches.length, 1);
    assert.equal(store.entries.has("requests/s1.json"), false);
  });

  it("drops a search nobody waits for any more", async () => {
    await request({ kind: "search", id: "old", query: "dune" });
    store.now += 6 * 60_000;
    await helper.tick();
    assert.equal(mam.searches.length, 0);
    assert.equal(store.entries.has("requests/old.json"), false);
  });

  it("reads only the ring while there is nothing to do", async () => {
    await helper.tick();
    store.reads = 0;
    await helper.tick();
    assert.equal(store.reads, 1);
  });

  it("downloads the best format and copies it when it is complete", async () => {
    const files = { "Dune.pdf": Buffer.from("pdf"), "Dune.epub": EPUB };
    const torrent = makeTorrent("Dune", files);
    mam.torrents.set(5, torrent);
    await download("d1", 5);
    const running = await inState("d1", "downloading");
    assert.equal(running.percent, 50);
    assert.equal(running.seeders, 7);
    const { hash } = parseTorrent(torrent);
    assert.equal(qb.torrents.get(hash)!.category, "books");

    await qb.finish(hash, Object.values(files));
    const done = await inState("d1", "copied");
    assert.equal(done.fileName, "Dune.epub");
    assert.deepEqual(store.entries.get("files/d1")!.data, EPUB);
    assert.equal(settled, 1);
    assert.equal(store.entries.has("requests/d1.json"), true, "the server takes the request away");
  });

  it("goes on after a restart, and does not repeat what is done", async () => {
    const torrent = makeTorrent(null, { "Dune.epub": EPUB });
    mam.torrents.set(5, torrent);
    await download("d1", 5);
    await inState("d1", "downloading");
    helper = start();
    await qb.finish(parseTorrent(torrent).hash, [EPUB]);
    await inState("d1", "copied");
    store.entries.delete("files/d1");
    helper = start();
    await helper.tick();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(store.entries.has("files/d1"), false);
  });

  it("asks which file is meant when a torrent has several books", async () => {
    const files = { "One.epub": Buffer.from("one"), "Two.epub": Buffer.from("two") };
    const torrent = makeTorrent("Series", files);
    mam.torrents.set(6, torrent);
    await download("d2", 6);
    const question = await inState("d2", "choose");
    assert.deepEqual(
      question.files.map((file) => file.path),
      ["Series/One.epub", "Series/Two.epub"],
    );
    await qb.finish(parseTorrent(torrent).hash, Object.values(files));
    await download("d2", 6, "Series/Two.epub");
    await inState("d2", "copied");
    assert.equal(store.entries.get("files/d2")!.data.toString(), "two");
  });

  it("spends one wedge when asked, also when it starts again", async () => {
    mam.torrents.set(5, makeTorrent(null, { "Dune.epub": EPUB }));
    await download("w1", 5, null, true);
    await inState("w1", "downloading");
    assert.equal(mam.wedges, 1);
    helper = start();
    store.entries.delete("answers/w1.json");
    await inState("w1", "downloading");
    assert.equal(mam.wedges, 1);
  });

  it("downloads nothing when the wedge is refused", async () => {
    mam.wedges = 0;
    mam.torrents.set(5, makeTorrent(null, { "Dune.epub": EPUB }));
    await download("w2", 5, null, true);
    assert.equal(
      (await inState("w2", "error")).error,
      "The wedge could not be used: Not enough wedges. Nothing was downloaded.",
    );
    assert.equal(qb.torrents.size, 0);
  });

  it("does not start a torrent without an ebook", async () => {
    mam.torrents.set(7, makeTorrent("Dune", { "01.mp3": Buffer.from("a") }));
    await download("d3", 7);
    assert.match((await inState("d3", "error")).error!, /no ebook/);
    assert.equal(qb.torrents.size, 0);
  });

  it("passes on what MyAnonamouse says instead of a torrent", async () => {
    await download("d4", 404);
    assert.equal(
      (await inState("d4", "error")).error,
      "MyAnonamouse did not give the torrent: You have too many unsatisfied torrents",
    );
  });

  it("says so when it cannot see the downloads folder", async () => {
    const torrent = makeTorrent(null, { "Dune.epub": EPUB });
    mam.torrents.set(5, torrent);
    await download("d5", 5);
    await inState("d5", "downloading");
    Object.assign(qb.torrents.get(parseTorrent(torrent).hash)!, { state: "uploading", progress: 1 });
    assert.match((await inState("d5", "error")).error!, /same path as in the qBittorrent container/);
  });

  it("tries again while qBittorrent is away, and says why", async () => {
    mam.torrents.set(5, makeTorrent(null, { "Dune.epub": EPUB }));
    qb.close();
    await download("d6", 5);
    const waiting = await until<MamDownloadAnswer>("d6", (answer) => answer.error !== null);
    assert.equal(waiting.state, "downloading");
    assert.match(waiting.error!, /ECONNREFUSED|other side closed/);
    await until<MamDownloadAnswer>("d6", (answer) => answer.state === "error", 5 * 60_000);
  });

  it("keeps an outcome until the bucket takes it", async () => {
    mam.torrents.set(7, makeTorrent("Dune", { "x.txt": Buffer.from("a") }));
    await download("d7", 7);
    store.broken = true;
    await helper.tick();
    await new Promise((resolve) => setTimeout(resolve, 50));
    store.broken = false;
    store.now += 5_000;
    assert.match((await inState("d7", "error")).error!, /no ebook/);
  });

  it("stops following a request that was taken away, and clears old leftovers", async () => {
    mam.torrents.set(5, makeTorrent(null, { "Dune.epub": EPUB }));
    await download("d8", 5);
    await inState("d8", "downloading");
    await store.remove("requests/d8.json");
    await store.write("ring", "again");
    await helper.tick();
    await store.write("files/d8", "left");
    store.now += 25 * 60 * 60_000;
    await helper.tick();
    assert.equal(store.entries.has("files/d8"), false);
    assert.equal(store.entries.has("answers/d8.json"), false);
  });
});
