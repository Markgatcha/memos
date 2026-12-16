// Run from a MemOS checkout. Only utterances and question strings cross
// the process boundary. Reference IDs and labels stay with the scorer.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, arch, platform } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { strict as assert } from "node:assert";

const here = fileURLToPath(new URL(".", import.meta.url));
const dataset = "scripts/dataset/locomo/data/locomo10.json";
const metrics = "scripts/lib/bench-metrics.ts";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const sha = file => digest(readFileSync(file));
const out = process.argv[2];
if (!out) throw Error("Pass a fresh output directory");
const files = {
  [dataset]: "79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4",
  [metrics]: "b057679e1e1b1376605f3ee3dd01b4881f134869fc70c4534469680546581dd8",
};
for (const [path, hash] of Object.entries(files)) assert.equal(sha(path), hash);
const { aggregateMetrics, dedupeRankedIds } = await import(pathToFileURL(resolve(metrics)));
const data = JSON.parse(readFileSync(dataset, "utf8"));
const categories = ["", "multi_hop", "temporal", "open_domain", "single_hop", "adversarial"];
const k = 10;
const sessions = data.map(d => Object.entries(d.conversation)
  .filter(([key, chats]) => key !== "speaker_a" && key !== "speaker_b" &&
      !key.endsWith("_date_time") && Array.isArray(chats))
  .map(([, chats]) => chats.filter(c => c?.dia_id)));
const payload = data.map((d, i) => ({
  sessions: sessions[i].map(rows => rows.map(r => [r.speaker, r.text])),
  queries: d.qa.map(q => q.question),
}));
const sizes = sessions.map(ss => ss.length);
assert.equal(data.length, 10);
assert.equal(sessions.flat().length, 272);
assert.equal(sessions.flat(2).length, 5882);
assert.ok(Math.min(...sizes) > k);
assert.equal(data.flatMap(c => c.qa).length, 1986);
mkdirSync(out);
const summary = {
  system: "AI-Memory-Book",
  core: "856775d4e0d7fde81fb7ccc922b9922dff2cdd7f",
  memos: "aa01c7e9efddf81a2b0ab75747315ca7431a7ebc",
  sha256: { ...files, ...Object.fromEntries(["replay.mjs", "dialogue.py", "search.py"]
    .map(name => [name, sha(join(here, name))])) },
  hardware: { platform: platform(), arch: arch(), cpu: cpus()[0]?.model, node: process.version },
  sessionCounts: sizes, k, native: [], context: [],
};
const ranks = rows => digest(JSON.stringify(rows.map(r => [r.questionId, r.retrievedIds])));
let nativeRows;
for (const variant of ["native", "context"]) {
  for (let trial = 1; trial <= 3; trial++) {
    const run = spawnSync(process.env.PYTHON ?? "python3", [join(here, "search.py"), variant], {
      input: JSON.stringify(payload), encoding: "utf8", maxBuffer: 10_000_000,
      env: { ...process.env, MEMORY_BOOK_TEXT_BACKEND: "native" },
    });
    if (run.status !== 0) throw Error(run.stderr || run.error || "Search failed");
    const { results, seconds, sqlite, python, memory_book } = JSON.parse(run.stdout);
    assert.equal(memory_book, "0.13.0");
    assert.equal(results.length, data.length);
    summary.runtime = { python, sqlite, memory_book };
    const rows = data.flatMap((d, i) => {
      assert.equal(results[i].rows.length, d.qa.length);
      return d.qa.map((q, j) => {
        const [positions, latencyMs] = results[i].rows[j];
        assert.ok(positions.length <= k);
        const ids = positions.map(([s, p]) => {
          assert.ok(Number.isInteger(s) && Number.isInteger(p));
          return sessions[i][s][p].dia_id;
        });
        assert.equal(ids.length, dedupeRankedIds(ids).length);
        return {
          questionId: "conv" + i + "_q" + j,
          relevantIds: (q.evidence ?? []).filter(e => typeof e === "string" && e.length > 0),
          retrievedIds: ids,
          category: categories[q.category] ?? "cat_" + q.category,
          latencyMs,
        };
      });
    });
    const { perQuestion, ...scores } = aggregateMetrics(rows);
    assert.equal(scores.at10.questionCount, 1982);
    const ordered = ranks(perQuestion);
    if (trial !== 1) assert.equal(ordered, summary[variant][0].orderedRanksSha256);
    const report = {
      ...scores,
      development01: aggregateMetrics(rows.filter(r => /^conv[01]_/.test(r.questionId))).at10,
      remaining29: aggregateMetrics(rows.filter(r => /^conv[2-9]_/.test(r.questionId))).at10,
      orderedRanksSha256: ordered, seconds,
      indexSeconds: results.reduce((s, r) => s + r.index_seconds, 0),
      shortLists: rows.filter(r => r.retrievedIds.length < k).length,
      emptyLists: rows.filter(r => !r.retrievedIds.length).length,
    };
    if (variant === "native") {
      nativeRows = perQuestion;
    } else {
      const file = "questions-" + trial + ".jsonl";
      writeFileSync(join(out, file), perQuestion.map(q => JSON.stringify(q) + "\n").join(""));
      report.questionsSha256 = sha(join(out, file));
      if (process.argv.includes("--verify")) {
        const original = readFileSync(join(here, file), "utf8").trimEnd().split("\n").map(x => JSON.parse(x));
        const strip = ({ latencyMs, ...q }) => q;
        assert.deepEqual(perQuestion.map(strip), original.map(strip));
        const prior = JSON.parse(readFileSync(join(here, "measurement.json"), "utf8"));
        assert.equal(prior.context[trial - 1].questionsSha256, sha(join(here, file)));
        assert.equal(prior.native[trial - 1].orderedRanksSha256, summary.native[trial - 1].orderedRanksSha256);
        assert.deepEqual(prior.context[trial - 1].at10, report.at10);
        assert.deepEqual(prior.native[trial - 1].at10, summary.native[trial - 1].at10);
      }
      let improved = 0, lost = 0;
      for (const [i, row] of perQuestion.entries()) {
        if (!row.relevantIds.length) continue;
        const before = nativeRows[i].relevantRetrievedAt10;
        if (!before && row.relevantRetrievedAt10) improved++;
        if (before && !row.relevantRetrievedAt10) lost++;
      }
      report.pairedHit = { improved, lost, tied: scores.at10.questionCount - improved - lost };
    }
    console.log(variant, trial, report.at10.hitRate, report.at10.evidenceRecall,
                report.at10.allEvidenceRecall, report.orderedRanksSha256);
    summary[variant].push(report);
  }
}
writeFileSync(join(out, "measurement.json"), JSON.stringify(summary, null, 2) + "\n");
