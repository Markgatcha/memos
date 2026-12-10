// Packaging guards surround the unchanged official MemOS evaluator at K=20.
import { evaluateQueryAtK, dedupeRankedIds } from "./bench-metrics.ts";
import { atomicJson, outputPath, readRows, requireCondition } from "./artifact_io.mjs";

const args = process.argv.slice(2);
requireCondition(args.length === 1 || (args.length === 3 && args[1] === "--output"), "Usage: node score.mjs INPUT.jsonl.gz [--output NEW_REPORT.json]");
const input = args[0];
requireCondition(input.endsWith(".jsonl.gz"), "Input must end in .jsonl.gz; refusing ambiguous output derivation");
const output = outputPath(args[2] ?? input.replace(/\.jsonl\.gz$/, "-metrics.json"), [input]);
const rows = readRows(input);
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
      result[metric] = selected.length ? selected.reduce((sum, q) => sum + q[metric], 0) / selected.length : 0;
    }
    return result;
  }
  const report = aggregate(rows.map((_, i) => i));
  report.categories = Object.fromEntries([...new Set(rows.map(q => q.category))].map(category => [category, aggregate(rows.flatMap((q, i) => q.category === category ? [i] : []))]));
  report.failures = perQuestion.filter(q => !q.allEvidenceRecall);
  reports[name] = report;
}
atomicJson(output, { k: 20, scorer: "unchanged MemOS evaluateQueryAtK", reports }, [input]);
console.log(JSON.stringify(Object.fromEntries(Object.entries(reports).map(([name, r]) => [name, {n:r.questionCount, hit:r.hitRate, evidence:r.evidenceRecall, all:r.allEvidenceRecall, mrr:r.mrr}]))));
