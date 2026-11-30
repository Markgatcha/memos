#!/usr/bin/env node
/**
 * Bot-aware version of `all-contributors check`.
 *
 * The upstream command lists every GitHub contributor missing from
 * .all-contributorsrc, bots included, and always exits 0. This script runs
 * the same comparison but ignores bot accounts (GitHub `type: "Bot"` or a
 * `[bot]` login), and exits 1 when a human contributor is missing or when a
 * credited `code`/`test` contributor has no commits in the repository.
 *
 *   pnpm check:contributors          # uses GITHUB_TOKEN when set
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(resolve(root, ".all-contributorsrc"), "utf8"));
const { projectOwner, projectName } = config;

const isBot = (user) => user.type === "Bot" || /\[bot\]$/i.test(user.login);

async function repoContributors() {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "memos-check-contributors" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const users = [];
  for (let page = 1; ; page++) {
    const url = `https://api.github.com/repos/${projectOwner}/${projectName}/contributors?per_page=100&page=${page}`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const batch = await res.json();
    users.push(...batch);
    if (batch.length < 100) return users;
  }
}

const all = await repoContributors();
const bots = all.filter(isBot).map((u) => u.login);
const humans = all.filter((u) => !isBot(u)).map((u) => u.login.toLowerCase());
const credited = config.contributors.map((c) => ({ ...c, key: c.login.toLowerCase() }));

const missing = humans.filter((login) => !credited.some((c) => c.key === login));
const unknown = credited
  .filter((c) => !humans.includes(c.key))
  .filter((c) => c.contributions.includes("code") || c.contributions.includes("test"))
  .map((c) => c.login);
const botsCredited = credited.filter((c) => /\[bot\]$/i.test(c.login)).map((c) => c.login);

if (bots.length) console.log(`Ignored bots: ${bots.join(", ")}`);
let failed = false;
if (missing.length) {
  failed = true;
  console.log(`Missing from .all-contributorsrc: ${missing.join(", ")}`);
  console.log("  add them with: npx @all-contributors/cli add <login> <types>");
}
if (unknown.length) {
  failed = true;
  console.log(`Credited with code/test but no commits on GitHub: ${unknown.join(", ")}`);
}
if (botsCredited.length) {
  failed = true;
  console.log(`Bots must not be credited: ${botsCredited.join(", ")}`);
}
if (!failed) console.log(`OK: ${credited.length} contributor(s) credited, all human contributors listed.`);
process.exitCode = failed ? 1 : 0;
