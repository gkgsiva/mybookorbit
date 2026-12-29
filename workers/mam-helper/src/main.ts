import { setTimeout as sleep } from "node:timers/promises";

import { readConfig, type HelperConfig } from "./config.ts";
import { messageOf } from "./errors.ts";
import { Helper } from "./helper.ts";
import { log } from "./log.ts";
import { Mam } from "./mam.ts";
import { Qbittorrent } from "./qbittorrent.ts";
import { S3Store } from "./s3-store.ts";

/** MyAnonamouse takes a new address at most once an hour. */
const ADDRESS_EVERY_MS = 65 * 60_000;
const MAX_PAUSE_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

let config: HelperConfig;
try {
  config = readConfig(process.env);
} catch (error) {
  log("mam_helper.run", "fail", { error: messageOf(error) }, "the settings are not complete");
  process.exit(1);
}

/** A server that sleeps wakes up when its address is opened, and then does the work that is due. */
function wakeBookorbit(): void {
  if (config.bookorbitUrl)
    void fetch(config.bookorbitUrl, { signal: AbortSignal.timeout(MAX_PAUSE_MS) }).catch(() => undefined);
}

const mam = new Mam(config.mamUrl, config.mamId, config.dataDir);
const helper = new Helper({
  store: new S3Store(config.s3, config.folder),
  mam,
  qbittorrent: new Qbittorrent(config.qbittorrent),
  onSettled: wakeBookorbit,
});

async function reportAddress(url: string): Promise<void> {
  try {
    log(
      "mam_helper.address",
      "end",
      { answer: await mam.reportAddress(url) },
      "address reported to MyAnonamouse",
    );
  } catch (error) {
    log("mam_helper.address", "fail", { error: messageOf(error) }, "the address could not be reported");
  }
}

for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => process.exit(0));

log(
  "mam_helper.run",
  "start",
  { bucket: config.s3.bucket, folder: config.folder },
  "waiting for requests from BookOrbit",
);
const { dynamicIpUrl } = config;
if (dynamicIpUrl) {
  await reportAddress(dynamicIpUrl);
  setInterval(() => void reportAddress(dynamicIpUrl), ADDRESS_EVERY_MS);
}
if (config.dailyWake) setInterval(wakeBookorbit, DAY_MS);
let failures = 0;
while (true) {
  try {
    await helper.tick();
    failures = 0;
  } catch (error) {
    failures += 1;
    log(
      "mam_helper.run",
      "fail",
      { attempt: failures, error: messageOf(error) },
      "the bucket could not be read",
    );
  }
  await sleep(Math.min(config.pollMs * 2 ** Math.min(failures, 10), Math.max(MAX_PAUSE_MS, config.pollMs)));
}
