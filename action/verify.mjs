#!/usr/bin/env node
/**
 * memos-verify: evaluate MemOS retrieval on a committed corpus and fail when
 * Hit@k drops below a threshold.
 *
 * Scoring is the same as `memos eval --corpus` (`runRetrievalEval` in
 * src/eval.ts): for each case, search the query with `limit: k`; a case is a
 * hit when any relevant id is in the top k, and its reciprocal rank is
 * 1 / (rank of the first relevant id). It is computed here through the SDK's
 * `search` so the action also works with SDK releases that predate the
 * `eval` CLI command.
 *
 * Driven entirely by environment variables (set by action.yml from the
 * action inputs — never interpolated into shell), so it can also run
 * locally:
 *
 *   MEMOS_VERIFY_SDK_DIR=/tmp/memos   # npm prefix holding @mem-os/sdk
 *   MEMOS_VERIFY_CORPUS=corpus.json   # {memories?, cases} or [cases]
 *   MEMOS_VERIFY_DB=                  # optional existing MemOS database
 *   MEMOS_VERIFY_K=5
 *   MEMOS_VERIFY_THRESHOLD=0.8
 *   MEMOS_EMBEDDING_PROVIDER=model2vec
 *   MEMOS_VERIFY_OUT=/tmp/memos/report
 *   node action/verify.mjs
 *
 * Exit codes: 0 pass, 1 regression (Hit@k below threshold), 2 bad input.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const env = process.env;

function fail(message, code = 2) {
  console.error(`::error title=memos-verify::${message}`);
  console.error(`memos-verify: ${message}`);
  process.exit(code);
}

function setOutput(name, value) {
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

const sdkDir = env.MEMOS_VERIFY_SDK_DIR;
if (!sdkDir) fail("MEMOS_VERIFY_SDK_DIR is not set (the action's install step sets it).");
const sdkRoot = join(sdkDir, "node_modules", "@mem-os", "sdk");
const sdkEntry = join(sdkRoot, "dist", "index.js");
if (!existsSync(sdkEntry)) fail(`@mem-os/sdk is not installed under ${sdkDir} (missing ${sdkEntry}).`);

const corpusPath = env.MEMOS_VERIFY_CORPUS;
if (!corpusPath) fail("input 'corpus' is required.");
if (!existsSync(corpusPath)) fail(`corpus file not found: ${corpusPath}`);

const k = Number(env.MEMOS_VERIFY_K ?? "5");
if (!Number.isInteger(k) || k < 1) fail(`input 'k' must be a positive integer, got '${env.MEMOS_VERIFY_K}'.`);

const threshold = Number(env.MEMOS_VERIFY_THRESHOLD ?? "0.8");
if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
  fail(`input 'threshold' must be a number between 0 and 1, got '${env.MEMOS_VERIFY_THRESHOLD}'.`);
}

const provider = env.MEMOS_EMBEDDING_PROVIDER || "model2vec";
const outDir = resolve(env.MEMOS_VERIFY_OUT || "memos-verify-report");
mkdirSync(outDir, { recursive: true });

let corpus;
try {
  corpus = JSON.parse(readFileSync(corpusPath, "utf8"));
} catch (err) {
  fail(`corpus is not valid JSON (${corpusPath}): ${err.message}`);
}
const rawCases = Array.isArray(corpus) ? corpus : corpus?.cases;
const memories = Array.isArray(corpus) ? [] : (corpus?.memories ?? []);
if (!Array.isArray(rawCases) || rawCases.length === 0) {
  fail("corpus must be a JSON array of {query, relevantIds} or an object with a non-empty 'cases' array.");
}
rawCases.forEach((c, i) => {
  if (typeof c?.query !== "string" || !c.query.trim()) fail(`cases[${i}].query must be a non-empty string.`);
  if (!Array.isArray(c.relevantIds) || c.relevantIds.length === 0 || !c.relevantIds.every((id) => typeof id === "string")) {
    fail(`cases[${i}].relevantIds must be a non-empty array of memory ids.`);
  }
});
const cases = rawCases.map(({ query, relevantIds }) => ({ query, relevantIds }));

// ---------------------------------------------------------------------------
// Database: the committed one, or a fresh one seeded from corpus.memories
// ---------------------------------------------------------------------------

const { MemOS } = await import(pathToFileURL(sdkEntry).href);
let dbPath = env.MEMOS_VERIFY_DB ? resolve(env.MEMOS_VERIFY_DB) : "";
const seed = !dbPath;
if (!seed) {
  if (!existsSync(dbPath)) fail(`input 'db' points to a missing file: ${dbPath}`);
} else {
  if (!Array.isArray(memories) || memories.length === 0) {
    fail("no 'db' input and the corpus has no 'memories' array to seed a fresh database from.");
  }
  const ids = new Set();
  memories.forEach((m, i) => {
    if (typeof m?.id !== "string" || !m.id) fail(`memories[${i}].id must be a non-empty string.`);
    if (typeof m.content !== "string" || !m.content.trim()) fail(`memories[${i}].content must be a non-empty string.`);
    if (ids.has(m.id)) fail(`memories[${i}].id '${m.id}' is duplicated.`);
    ids.add(m.id);
  });
  cases.forEach((c, i) => {
    const unknown = c.relevantIds.filter((id) => !ids.has(id));
    if (unknown.length > 0) {
      console.log(`::warning title=memos-verify::cases[${i}] expects ids that are not in corpus.memories: ${unknown.join(", ")}`);
    }
  });
  dbPath = join(outDir, "memos-verify.db");
  for (const suffix of ["", "-wal", "-shm"]) rmSync(dbPath + suffix, { force: true });
}

const memos = new MemOS({ dbPath, embeddings: { enabled: true, provider } });
await memos.init();
// Corpus id -> stored node id. SDK releases before explicit-id support
// assign their own ids, so results are translated back to corpus ids.
const toCorpusId = new Map();
let report;
try {
  if (seed) {
    for (const m of memories) {
      const stored = await memos.store(m.content, {
        id: m.id,
        ...(m.type ? { type: m.type } : {}),
        ...(Array.isArray(m.tags) ? { tags: m.tags } : {}),
        ...(m.metadata && typeof m.metadata === "object" ? { metadata: m.metadata } : {}),
        // Corpus fixtures are trusted, deterministic inputs: keep the write
        // path from merging, superseding, or quarantining them.
        eventUpdate: false,
        quarantineScreen: false,
      });
      toCorpusId.set((stored?.node ?? stored).id, m.id);
    }
    console.log(`memos-verify: seeded ${memories.length} memories into ${dbPath} (embeddings: ${provider})`);
  }

  // ---------------------------------------------------------------------------
  // Evaluate (same scoring as `memos eval --corpus`)
  // ---------------------------------------------------------------------------

  const results = [];
  for (const c of cases) {
    const started = Date.now();
    const hits = await memos.search({ query: c.query, limit: k });
    const retrievedIds = hits.map((hit) => toCorpusId.get(hit.node.id) ?? hit.node.id);
    const rank = retrievedIds.findIndex((id) => c.relevantIds.includes(id));
    results.push({
      query: c.query,
      relevantIds: c.relevantIds,
      retrievedIds,
      hit: rank >= 0,
      reciprocalRank: rank >= 0 ? 1 / (rank + 1) : 0,
      latencyMs: Date.now() - started,
    });
  }
  const n = results.length;
  report = {
    mode: "corpus",
    k,
    cases: n,
    hitAtK: results.filter((r) => r.hit).length / n,
    mrr: results.reduce((sum, r) => sum + r.reciprocalRank, 0) / n,
    avgLatencyMs: results.reduce((sum, r) => sum + r.latencyMs, 0) / n,
    results,
  };
} finally {
  await memos.close();
}
writeFileSync(join(outDir, "cases.json"), JSON.stringify(cases, null, 2));

// ---------------------------------------------------------------------------
// Verdict + readable diff
// ---------------------------------------------------------------------------

const passed = report.hitAtK >= threshold;
const delta = (report.hitAtK - threshold) * 100;
const missed = report.results.filter((r) => !r.hit);

const lines = [
  `## memos-verify: ${passed ? "PASS" : "FAIL"}`,
  "",
  `| Metric | Value |`,
  `| --- | --- |`,
  `| Hit@${report.k} | **${pct(report.hitAtK)}** (threshold ${pct(threshold)}, ${delta >= 0 ? "+" : ""}${delta.toFixed(1)} pp) |`,
  `| MRR | ${report.mrr.toFixed(3)} |`,
  `| Cases | ${report.cases} |`,
  `| Avg latency | ${report.avgLatencyMs.toFixed(1)} ms |`,
  `| Embeddings | ${provider} |`,
  "",
];
if (missed.length > 0) {
  lines.push(`### Missed cases (${missed.length})`, "");
  for (const r of missed) {
    lines.push(`- \`${r.query}\``);
    lines.push(`  - expected: ${r.relevantIds.map((id) => `\`${id}\``).join(", ")}`);
    lines.push(`  - got top-${report.k}: ${r.retrievedIds.length ? r.retrievedIds.map((id) => `\`${id}\``).join(", ") : "(nothing)"}`);
  }
  lines.push("");
}
const markdown = lines.join("\n");

writeFileSync(join(outDir, "memos-eval-report.json"), JSON.stringify({ threshold, provider, passed, ...report }, null, 2));
writeFileSync(join(outDir, "memos-eval-report.md"), markdown);
if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`);

setOutput("hit-at-k", report.hitAtK);
setOutput("mrr", report.mrr);
setOutput("passed", passed);
setOutput("report", join(outDir, "memos-eval-report.json"));

console.log(markdown);
if (!passed) {
  console.error(
    `::error title=Retrieval regression::Hit@${report.k} ${pct(report.hitAtK)} is below the ${pct(threshold)} threshold (${missed.length} of ${report.cases} cases missed).`,
  );
  process.exit(1);
}
