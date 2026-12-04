#!/usr/bin/env node
/**
 * Point the Homebrew formula at a published @mem-os/sdk version.
 *
 *   node scripts/update-homebrew-formula.mjs --version 1.6.28 \
 *     [--formula packaging/homebrew/memos.rb] [--out path/to/memos.rb]
 *
 * Downloads the npm tarball, checks it against the registry's published
 * `dist.integrity` (SHA-512), then rewrites the formula's `url` and
 * `sha256`. Without --out the formula is updated in place. Retries while a
 * just-published version propagates through the registry. Exits non-zero on
 * any mismatch, so a stale or wrong checksum is never written.
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const REGISTRY = "https://registry.npmjs.org";
const PACKAGE = "@mem-os/sdk";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const version = arg("--version");
const formulaPath = arg("--formula", "packaging/homebrew/memos.rb");
const outPath = arg("--out", formulaPath);
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("usage: update-homebrew-formula.mjs --version X.Y.Z [--formula f] [--out f]");
  process.exit(2);
}

async function fetchWithRetry(url, as) {
  let lastError;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(url);
      if (res.ok) return as === "json" ? res.json() : Buffer.from(await res.arrayBuffer());
      lastError = new Error(`${url}: HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < 6) await new Promise((r) => setTimeout(r, attempt * 5000));
  }
  throw lastError;
}

const meta = await fetchWithRetry(`${REGISTRY}/${PACKAGE}/${version}`, "json");
const tarballUrl = meta?.dist?.tarball;
const integrity = meta?.dist?.integrity;
if (!tarballUrl || !integrity?.startsWith("sha512-")) {
  console.error(`registry metadata for ${PACKAGE}@${version} has no tarball/sha512 integrity`);
  process.exit(1);
}

const tarball = await fetchWithRetry(tarballUrl, "buffer");
const sha512 = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
if (sha512 !== integrity) {
  console.error(`integrity mismatch for ${tarballUrl}: registry ${integrity}, downloaded ${sha512}`);
  process.exit(1);
}
const sha256 = createHash("sha256").update(tarball).digest("hex");

const formula = readFileSync(formulaPath, "utf8");
const urlLine = /^(\s*url\s+)"https:\/\/registry\.npmjs\.org\/[^"]+\.tgz"/m;
const shaLine = /^(\s*sha256\s+)"[0-9a-f]{64}"/m;
if (!urlLine.test(formula) || !shaLine.test(formula)) {
  console.error(`${formulaPath}: could not find the npm url / sha256 lines to update`);
  process.exit(1);
}
const updated = formula
  .replace(urlLine, `$1"${tarballUrl}"`)
  .replace(shaLine, `$1"${sha256}"`);
writeFileSync(outPath, updated);
console.log(`${outPath}: ${PACKAGE}@${version}`);
console.log(`  url    ${tarballUrl}`);
console.log(`  sha256 ${sha256}`);
console.log(updated === formula ? "  (unchanged)" : "  (updated)");
