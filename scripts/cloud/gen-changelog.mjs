#!/usr/bin/env node
// CHANGELOG.md is generated from server/src/modules/fork-info/fork-changelog.ts, which the
// About this build page also reads. Edit that file, then run this with Node 24 (it strips the
// TypeScript types on import). Usage: [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// Node warns that the .ts file is an ES module in a CommonJS package; that is expected here.
process.removeAllListeners("warning");
const source = join(root, "server/src/modules/fork-info/fork-changelog.ts");
const { FORK_CHANGELOG: data } = await import(pathToFileURL(source).href);
const target = join(root, "CHANGELOG.md");

const lines = [
  "# Changelog",
  "",
  "<!-- GENERATED from server/src/modules/fork-info/fork-changelog.ts by scripts/cloud/gen-changelog.mjs. Do not edit. -->",
  "",
  `This fork is based on [${data.base.name} ${data.base.version}](${data.base.url}) (commit \`${data.base.commit}\`). The versions below are the fork's own.`,
  "",
];
for (const release of data.releases) {
  lines.push(`## ${release.version} (${release.date}): ${release.title}`, "");
  for (const change of release.changes) lines.push(`- ${change}`);
  const pulls = release.pulls.map((n) => `[#${n}](${data.repository}/pull/${n})`).join(", ");
  lines.push("", `Pull requests: ${pulls}`, "");
}
const expected = lines.join("\n");

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(target, "utf8");
  } catch {
    // reported below
  }
  if (current !== expected) {
    console.error("CHANGELOG.md is out of date. Run: node scripts/cloud/gen-changelog.mjs");
    process.exit(1);
  }
  console.log("CHANGELOG.md is up to date.");
} else {
  writeFileSync(target, expected);
  console.log("Wrote CHANGELOG.md");
}
