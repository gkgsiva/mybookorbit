import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { after, before, describe, it } from "node:test";

import { readConfig } from "../src/config.ts";
import { Mam, parseSize, toAccount, toTorrent } from "../src/mam.ts";
import { Qbittorrent } from "../src/qbittorrent.ts";
import { S3Store } from "../src/s3-store.ts";
import { bestBookFiles, parseTorrent } from "../src/torrent.ts";
import { bencode, fakeMam, fakeQbittorrent, makeTorrent } from "./fakes.ts";

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "mam-clients-"));
});
after(() => rm(dir, { recursive: true, force: true }));

describe("settings", () => {
  it("names everything that is missing", () => {
    assert.throws(
      () => readConfig({ S3_BUCKET_NAME: "b" }),
      /Set MAM_ID, QBITTORRENT_URL, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY$/,
    );
  });

  it("uses the folder and region BookOrbit uses", () => {
    const env = {
      MAM_ID: "mam_id=x",
      QBITTORRENT_URL: "http://qb:8080/",
      S3_BUCKET_NAME: "b",
      AWS_ACCESS_KEY_ID: "k",
      AWS_SECRET_ACCESS_KEY: "s",
    };
    const config = readConfig({ ...env, AWS_REGION: "eu-west-1", S3_BASE_FOLDER: "/my/books/" });
    assert.equal(config.mamId, "x");
    assert.equal(config.qbittorrent.url, "http://qb:8080");
    assert.equal(config.folder, "my/books/downloads/");
    assert.equal(config.s3.endpoint, "https://s3.eu-west-1.amazonaws.com");
  });
});

describe("torrents", () => {
  it("names a torrent by the hash of its info part", () => {
    const info = { length: 3, name: "a.epub", "piece length": 1, pieces: "" };
    const plain = parseTorrent(bencode({ info }));
    assert.deepEqual(plain.files, [{ path: "a.epub", sizeBytes: 3 }]);
    assert.equal(parseTorrent(bencode({ announce: "x", comment: "y", info })).hash, plain.hash);
    assert.notEqual(parseTorrent(bencode({ info: { ...info, length: 4 } })).hash, plain.hash);
  });

  it("refuses anything else", () => {
    for (const data of ["", "d", "d4:info", "<html>", "d4:infoi1ee", "l".repeat(100)]) {
      assert.throws(() => parseTorrent(Buffer.from(data)), /not a torrent file/);
    }
  });

  it("prefers EPUB and leaves audio out", () => {
    const { files } = parseTorrent(
      makeTorrent("x", { "a.mobi": Buffer.alloc(1), "a.EPUB": Buffer.alloc(1), "a.mp3": Buffer.alloc(1) }),
    );
    assert.deepEqual(
      bestBookFiles(files).map((file) => file.path),
      ["x/a.EPUB"],
    );
    assert.deepEqual(bestBookFiles([{ path: "a.mp3", sizeBytes: 1 }]), []);
  });
});

describe("MyAnonamouse", () => {
  it("reads sizes and rows in the forms it uses", () => {
    assert.equal(parseSize("1.5 MiB"), 1572864);
    assert.equal(parseSize("1,024"), 1024);
    assert.equal(parseSize(null), 0);
    const torrent = toTorrent({
      id: "9",
      title: "Ender&#039;s Game",
      author_info: '{"1":"Orson Scott Card"}',
      series_info: '{"2":["Ender","1"]}',
      filetype: "epub mobi",
      lang_code: "eng",
      free: "0",
      vip: 1,
      my_snatched: "1",
    });
    assert.deepEqual(
      [
        torrent.id,
        torrent.title,
        torrent.authors,
        torrent.series,
        torrent.formats,
        torrent.freeleech,
        torrent.vip,
        torrent.snatched,
      ],
      [9, "Ender's Game", ["Orson Scott Card"], "Ender #1", ["epub", "mobi"], false, true, true],
    );
    assert.deepEqual(toTorrent({ id: 1, author_info: "", series_info: "broken" }).authors, []);
  });

  it("reads the account in the old and the new form", () => {
    assert.equal(toAccount({ username: "a", unsat: { count: "3" } })!.unsatisfied, 3);
    assert.equal(toAccount({ username: "a" })!.unsatisfied, null);
    assert.equal(toAccount({ error: "x" }), null);
  });

  it("does not say a wedge is unspent when the answer got lost, and reports the address", async () => {
    const mam = await fakeMam("first");
    try {
      const client = new Mam(mam.url, "first", join(dir, "address"));
      assert.equal(await client.reportAddress(mam.url), "Completed");
      mam.close();
      await assert.rejects(client.useWedge(1), /not clear if the wedge was spent/);
    } finally {
      mam.close();
    }
  });

  it("keeps the newest cookie across restarts, and falls back to the configured one", async () => {
    const mam = await fakeMam("first");
    try {
      mam.rotateTo = "second";
      assert.deepEqual(await new Mam(mam.url, "first", dir).search("x"), []);
      assert.equal(mam.session, "second");
      const restarted = new Mam(mam.url, "first", dir);
      assert.deepEqual(await restarted.search("x"), []);
      mam.session = "first";
      assert.deepEqual(await restarted.search("x"), []);
      mam.session = "other";
      await assert.rejects(restarted.search("x"), /refused the login of the helper/);
    } finally {
      mam.close();
    }
  });
});

describe("qBittorrent", () => {
  it("signs in once, and follows the torrent it added", async () => {
    const qb = await fakeQbittorrent(dir, "siva", "pw");
    try {
      const client = new Qbittorrent({ url: qb.url, username: "siva", password: "pw", category: "books" });
      const torrent = makeTorrent(null, { "a.epub": Buffer.from("a") });
      const { hash } = parseTorrent(torrent);
      assert.equal(await client.status(hash), null);
      await client.add(torrent, hash);
      qb.torrents.get(hash)!.progress = 0.9;
      assert.equal((await client.status(hash))!.percent, 90);
      assert.equal(qb.logins, 1);
      const wrong = new Qbittorrent({ url: qb.url, username: "siva", password: "no", category: "books" });
      await assert.rejects(wrong.status(hash), /refused the user name or password/);
    } finally {
      qb.close();
    }
  });
});

describe("S3", () => {
  it("signs its requests, sends the size of a file and follows long listings", async () => {
    const seen: { method: string; url: string; length: string | undefined; signed: boolean; body: string }[] =
      [];
    const server = createServer((req, res) => {
      void buffer(req).then((body) => {
        const signed = /^AWS4-HMAC-SHA256 Credential=k\/\d+\/eu-west-1\/s3\//.test(
          req.headers.authorization ?? "",
        );
        seen.push({
          method: req.method!,
          url: req.url!,
          length: req.headers["content-length"],
          signed,
          body: body.toString(),
        });
        if (req.url!.includes("missing"))
          return res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>");
        if (req.url!.includes("denied"))
          return res.writeHead(403).end("<Error><Code>AccessDenied</Code></Error>");
        const page = req.url!.includes("continuation-token") ? 2 : 1;
        const more = page === 1 ? "<NextContinuationToken>a&amp;b</NextContinuationToken>" : "";
        const contents = `<Contents><Key>base/requests/${page}.json</Key><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents>`;
        res.end(
          req.url!.includes("list-type")
            ? `<ListBucketResult>${contents}${more}</ListBucketResult>`
            : "hello",
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const store = new S3Store(
        { bucket: "b", region: "eu-west-1", endpoint, accessKeyId: "k", secretAccessKey: "s" },
        "base/",
      );
      assert.equal(await store.read("ring"), "hello");
      assert.equal(await store.read("missing"), null);
      await assert.rejects(store.read("denied"), /S3 answered 403 AccessDenied/);
      const path = join(dir, "upload");
      await writeFile(path, "book bytes");
      await store.upload("files/1", path);
      assert.deepEqual(seen.at(-1), {
        method: "PUT",
        url: "/b/base/files/1",
        length: "10",
        signed: true,
        body: "book bytes",
      });
      const listed = await store.list("requests/");
      assert.deepEqual(
        listed.map((entry) => entry.name),
        ["requests/1.json", "requests/2.json"],
      );
      assert.equal(listed[0]!.modifiedAt, Date.UTC(2026, 0, 1));
      assert.match(seen.at(-1)!.url, /continuation-token=a%26b/);
      assert.ok(seen.every((request) => request.signed));
    } finally {
      server.close();
    }
  });
});
