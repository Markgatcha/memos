// Calls the unchanged official MemOS evaluator for every query at K=20.
import fs from "node:fs";
import zlib from "node:zlib";
import { evaluateQueryAtK, dedupeRankedIds } from "./bench-metrics.ts";

const path = process.argv[2];
const rows = zlib.gunzipSync(fs.readFileSync(path)).toString("utf8").trim().split("\n").map(JSON.parse);
if (rows.some(q => !q.relevantIds.length)) throw Error("Unexpected unscoreable question; exclusion convention must be explicit");
const names = Object.keys(rows[0].retrievedIds);
const reports = {};
for (const name of names) {
  const perQuestion = rows.map(q => ({
    questionId: q.questionId, category: q.category,
    ...evaluateQueryAtK(q.relevantIds, dedupeRankedIds(q.retrievedIds[name]), 20),
  }));
  function aggregate(indices) {
    const selected = indices.map(i => perQuestion[i]);
    const result = { questionCount: selected.length };
    for (const metric of ["hitRate", "evidenceRecall", "allEvidenceRecall", "precision", "mrr", "ndcg"]) {
      result[metric] = selected.reduce((sum, q) => sum + q[metric], 0) / selected.length;
    }
    return result;
  }
  const report = aggregate(rows.map((_, i) => i));
  report.categories = Object.fromEntries([...new Set(rows.map(q => q.category))].map(category => [category, aggregate(rows.flatMap((q, i) => q.category === category ? [i] : []))]));
  report.failures = perQuestion.filter(q => !q.allEvidenceRecall);
  reports[name] = report;
}
const output = path.replace(/\.jsonl\.gz$/, "-metrics.json");
fs.writeFileSync(output, JSON.stringify({ k: 20, scorer: "unchanged MemOS evaluateQueryAtK", reports }, null, 2) + "\n");
console.log(JSON.stringify(Object.fromEntries(Object.entries(reports).map(([name, r]) => [name, {n: r.questionCount, hit: r.hitRate, evidence: r.evidenceRecall, all: r.allEvidenceRecall, mrr:r.mrr}]))));
