#!/usr/bin/env node
// Heroku's heroku.yml builder uses the legacy Docker builder, which rejects BuildKit-only
// syntax such as `RUN --mount=type=cache`. Dockerfile.heroku is the upstream Dockerfile with
// those flags removed, so upstream merges only need this script rerun.
// Usage: node scripts/cloud/gen-heroku-dockerfile.mjs [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const source = readFileSync(join(root, "Dockerfile"), "utf8");
const targetPath = join(root, "Dockerfile.heroku");

const header =
  "# GENERATED from Dockerfile by scripts/cloud/gen-heroku-dockerfile.mjs. Do not edit.\n" +
  "# Heroku's builder has no BuildKit, so RUN --mount flags are removed.\n";

const body = source.replace(/^RUN (?:--mount=\S+\s+)+(?:\\\r?\n\s*)?/gm, "RUN ");
const expected = header + body;

if (/--mount=/.test(body)) {
  console.error("Dockerfile.heroku would still contain --mount; update the generator.");
  process.exit(1);
}

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(targetPath, "utf8");
  } catch {
    // missing file is reported below
  }
  if (current !== expected) {
    console.error("Dockerfile.heroku is out of date. Run: node scripts/cloud/gen-heroku-dockerfile.mjs");
    process.exit(1);
  }
  console.log("Dockerfile.heroku is up to date.");
} else {
  writeFileSync(targetPath, expected);
  console.log("Wrote Dockerfile.heroku");
}
