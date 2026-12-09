#!/usr/bin/env node
/**
 * Prepare an SDK release: bump every published version surface and cut the
 * CHANGELOG `## [Unreleased]` section into a dated version section.
 *
 *   node scripts/prepare-release.mjs 1.7.0 [--date YYYY-MM-DD] [--dry-run]
 *
 * The version surfaces mirror what `scripts/check-versions.mjs` and
 * `scripts/check-server-json.mjs` gate. check-versions runs at the end as the
 * final consistency check. CHANGELOG entries are moved, never invented. The
 * desktop app (apps/desktop-gpui) has its own version and is not touched.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_URL = "https://github.com/Markgatcha/memos";
const USAGE = `Usage: node scripts/prepare-release.mjs <version> [--date YYYY-MM-DD] [--dry-run]

Bumps package.json, pyproject.toml and the other version surfaces gated by
check-versions.mjs. Moves CHANGELOG [Unreleased] entries under [<version>].

  --date      Release date for the CHANGELOG heading (default: today, UTC)
  --dry-run   Print the planned changes; write nothing
  --help      Show this message`;

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(USAGE);
  process.exit(args.length === 0 ? 1 : 0);
}

const dryRun = args.includes("--dry-run");
const dateIndex = args.indexOf("--date");
const date = dateIndex >= 0 ? args[dateIndex + 1] : new Date().toISOString().slice(0, 10);
const next = args.find((arg, i) => !arg.startsWith("-") && !(dateIndex >= 0 && i === dateIndex + 1));

if (!next || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(next)) fail(`invalid version: ${next ?? "(none)"}`);
// check-versions.mjs (and the README badge regex) only accept stable
// x.y.z — reject prereleases now, before any file is rewritten, so a
// failed run never leaves half-bumped manifests behind.
if (next.includes("-")) fail(`prepare-release only cuts stable releases; got ${next}`);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) fail(`invalid --date: ${date}`);

const current = JSON.parse(read("package.json")).version;
if (current === next) fail(`package.json is already at ${next}`);

const v = escapeRegExp(current);
// [file, regex matching the current version in context, max replacements]
const TARGETS = [
  ["package.json", `("version":\\s*")${v}(")`, 1],
  ["package-lock.json", `("version":\\s*")${v}(")`, 2], // root + packages[""]
  ["pyproject.toml", `(^version\\s*=\\s*")${v}(")`, 1],
  ["uv.lock", `(name = "mem-os-python"\\r?\\nversion = ")${v}(")`, 1],
  ["memos/__init__.py", `(__version__\\s*=\\s*")${v}(")`, 1],
  ["server.json", `("version":\\s*")${v}(")`, Infinity],
  ["plugin.json", `("version":\\s*")${v}(")`, 1],
  ["plugin/plugin.json", `("version":\\s*")${v}(")`, 1],
  ["plugin/.claude-plugin/plugin.json", `("version":\\s*")${v}(")`, 1],
  [".claude-plugin/marketplace.json", `("version":\\s*")${v}(")`, Infinity],
  [".cursor-plugin/plugin.json", `("version":\\s*")${v}(")`, 1],
  ["gemini-extension.json", `("version":\\s*")${v}(")`, 1],
  ["gemini-extension.json", `(@mem-os/sdk@)${v}()`, Infinity],
  ["mcp.json", `(@mem-os/sdk@)${v}()`, Infinity],
  ["plugin/mcp.json", `(@mem-os/sdk@)${v}()`, Infinity],
  ["plugin/.mcp.json", `(@mem-os/sdk@)${v}()`, Infinity],
  [".cursor-plugin/mcp.json", `(@mem-os/sdk@)${v}()`, Infinity],
  ["README.md", `(canonical, always-current build \\(v)${v}(\\))`, 1],
  // Both the generated llms.txt AND its source doc: bumping only llms.txt
  // leaves docs:llms:check failing on the next CI run.
  ["llms.txt", `(FastAPI OpenAPI document \\(MemOS )${v}(\\))`, 1],
  ["docs/reference/http-api.md", `(FastAPI OpenAPI document \\(MemOS )${v}(\\))`, 1],
  ["integrations/dify/memos-openapi.yaml", `(^  version: )${v}($)`, 1],
  // check-versions gates CITATION.cff; missing it here fails the release.
  ["CITATION.cff", `(^version: ")${v}(")`, 1],
];

const files = new Map();
const report = [];
for (const [file, source, max] of TARGETS) {
  if (!existsSync(resolve(root, file))) {
    report.push(`  skip   ${file} (missing)`);
    continue;
  }
  const text = files.get(file) ?? read(file);
  let count = 0;
  const updated = text.replace(new RegExp(source, "gm"), (whole, before, after) =>
    count < max ? (count++, `${before}${next}${after}`) : whole,
  );
  files.set(file, updated);
  report.push(count > 0 ? `  bump   ${file} (${count})` : `  WARN   ${file}: ${current} not found`);
}

files.set("CHANGELOG.md", cutChangelog(read("CHANGELOG.md")));
report.push(`  cut    CHANGELOG.md [Unreleased] -> [${next}] - ${date}`);

console.log(`[prepare-release] ${current} -> ${next}${dryRun ? " (dry run)" : ""}`);
console.log(report.join("\n"));

if (dryRun) {
  console.log("[prepare-release] dry run: nothing written");
  process.exit(0);
}

for (const [file, text] of files) writeFileSync(resolve(root, file), text);

const check = spawnSync(process.execPath, [resolve(root, "scripts/check-versions.mjs")], { stdio: "inherit" });
if (check.status !== 0) fail("check-versions failed after the bump; fix the surfaces listed above");

console.log(`[prepare-release] done. Review with \`git diff\`, then commit "Release v${next}".`);

function cutChangelog(text) {
  const head = /^## \[Unreleased\][^\n]*\n/m.exec(text);
  if (!head) fail("CHANGELOG.md has no `## [Unreleased]` heading");
  if (new RegExp(`^## \\[${escapeRegExp(next)}\\]`, "m").test(text)) {
    fail(`CHANGELOG.md already has a [${next}] section`);
  }
  const bodyStart = head.index + head[0].length;
  const nextSection = text.slice(bodyStart).search(/^## \[/m);
  const bodyEnd = nextSection < 0 ? text.length : bodyStart + nextSection;
  const body = text.slice(bodyStart, bodyEnd).trim();
  if (!body) fail("CHANGELOG.md [Unreleased] is empty; nothing to release");

  let out = `${text.slice(0, bodyStart)}\n## [${next}] - ${date}\n\n${body}\n\n${text.slice(bodyEnd)}`;

  // Footer links: [Unreleased] compares from the new tag; add the new version.
  const unreleasedLink = /^\[Unreleased\]: (\S+)\/compare\/v(\S+?)\.\.\.HEAD$/m;
  const link = unreleasedLink.exec(out);
  if (link) {
    out = out.replace(
      unreleasedLink,
      `[Unreleased]: ${link[1]}/compare/v${next}...HEAD\n[${next}]: ${link[1]}/compare/v${link[2]}...v${next}`,
    );
  } else {
    console.warn(`[prepare-release] WARN no [Unreleased] compare link; add [${next}]: ${REPO_URL}/compare/v${current}...v${next}`);
  }
  return out;
}

function read(file) {
  return readFileSync(resolve(root, file), "utf8");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fail(message) {
  console.error(`[prepare-release] ${message}`);
  process.exit(1);
}
