/** Full historical regression: unchanged official metric, strict improvement gate. */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const nativeDirectory = path.join(root, "benchmarks/reports/round4-20261211/convomem");
const priorHybridDirectory = path.join(nativeDirectory, "hybrid-transfer");
const runDirectory = path.join(here, "full-regression");
function requireThat(value, reason) { if (!value) throw new Error(reason); }
function sha(raw) { return createHash("sha256").update(raw).digest("hex"); }
function load(file) { return JSON.parse(fs.readFileSync(file)); }
function writeOnce(file, bytes) {
  if (fs.existsSync(file)) requireThat(fs.readFileSync(file).equals(Buffer.from(bytes)), `Refusing to overwrite evidence: ${file}`);
  else fs.writeFileSync(file, bytes, { flag: "wx" });
}
const keys = ["hitRate", "evidenceRecall", "allEvidenceRecall"];
requireThat(process.argv.length === 4, "Usage: node full_audit_and_score.mjs CACHE TRIAL_NUMBER|summary");
const cache = path.resolve(process.argv[2]), mode = process.argv[3];
const freezeBytes = fs.readFileSync(path.join(here, "full-freeze.json")), freeze = JSON.parse(freezeBytes);
requireThat(freeze.variant === "convomem-quality-full-regression", "Wrong experiment");
for (const [rel, expected] of Object.entries(freeze.sourceHashes))
  requireThat(sha(fs.readFileSync(path.join(root, rel))) === expected, `Frozen source changed: ${rel}`);
for (const [rel, expected] of Object.entries(freeze.referenceFiles))
  requireThat(sha(fs.readFileSync(path.join(root, rel))) === expected, `Preserved reference changed: ${rel}`);
const sourceBytes = fs.readFileSync(path.join(cache, "source-only.json"));
const evaluationBytes = fs.readFileSync(path.join(cache, "evaluation-only.json"));
requireThat(sha(sourceBytes) === freeze.inputs.sourceOnly.sha256, "Source-only pin");
requireThat(sha(evaluationBytes) === freeze.inputs.evaluationOnly.sha256, "Evaluator-only pin");
const sources = JSON.parse(sourceBytes), evaluation = JSON.parse(evaluationBytes);
requireThat(sources.length === 525 && evaluation.length === 525, "Full original input required");
const manifestRaw = fs.readFileSync(path.join(cache, "source-manifest.json"));
requireThat(sha(manifestRaw) === freeze.inputs.sourceManifestSha256, "Source manifest changed");
const manifest = JSON.parse(manifestRaw);
for (const [rel, pin] of Object.entries(manifest.officialFiles)) {
  const raw = fs.readFileSync(path.join(cache, "official", rel));
  requireThat(raw.length === pin.bytes && sha(raw) === pin.sha256, `Official source changed: ${rel}`);
}
const { aggregateMetrics, evaluateQueryAtK } = await import(pathToFileURL(path.join(cache, "official/scripts/lib/bench-metrics.ts")));
const published = load(path.join(cache, "official/docs/artifacts/convomem-525-retrieval.json"));
const native = JSON.parse(gunzipSync(fs.readFileSync(path.join(nativeDirectory, "trial-1/scored.json.gz"))));
const nativeSummary = load(path.join(nativeDirectory, "summary.json"));
requireThat(nativeSummary.allTrialRankingsIdentical, "Frozen native baseline must match all three native trials");
const priorHybrid = JSON.parse(gunzipSync(fs.readFileSync(path.join(priorHybridDirectory, "trial-1/scored.json.gz"))));
const priorHybridSummary = load(path.join(priorHybridDirectory, "summary.json"));
requireThat(priorHybridSummary.allTrialRankingsIdentical, "Prior hybrid must have three identical reference rankings");
const nativeReport = aggregateMetrics(native.perQuestion), publishedReport = aggregateMetrics(published.perQuestion);
const priorHybridReport = aggregateMetrics(priorHybrid.perQuestion);
requireThat(priorHybridReport.at10.questionCount === 387, "Prior hybrid denominator changed");
for (const key of keys) {
  requireThat(nativeReport.at10[key] === freeze.protocol.nativeKnownAt10[key], `Native reference mismatch ${key}`);
  requireThat(priorHybridReport.at10[key] === freeze.protocol.hybridKnownAt10[key], `Prior hybrid reference mismatch ${key}`);
  requireThat(Math.abs(publishedReport.at10[key] - published.metrics.at10[key]) < 1e-12, `Published metric/scorer mismatch ${key}`);
}

function paired(rows, reference) {
  const result = {};
  for (const key of keys) result[key] = { wins: 0, losses: 0, ties: 0 };
  rows.forEach((row, index) => {
    if (!row.relevantIds.length) return;
    const a = evaluateQueryAtK(row.relevantIds, row.retrievedIds, 10);
    const b = evaluateQueryAtK(row.relevantIds, reference[index].retrievedIds, 10);
    for (const key of keys) result[key][a[key] > b[key] ? "wins" : a[key] < b[key] ? "losses" : "ties"]++;
  });
  return result;
}

function auditTrial(trial) {
  const dir = path.join(runDirectory, `trial-${trial}`), started = load(path.join(dir, "started.json")), completion = load(path.join(dir, "completion.json"));
  const raw = fs.readFileSync(path.join(dir, "retrieval.jsonl"));
  requireThat(completion.trial === trial && completion.inputQuestions === 525, "Incomplete or wrong trial");
  requireThat(/^[0-9a-f]{40}$/.test(completion.sourceCommit) && completion.publishedPinnedFilesVerified === Object.keys(freeze.sourceHashes).length + Object.keys(freeze.coreSourceHashes).length + 1, "Published source identity missing");
  requireThat(completion.runtime.python === freeze.runtime.python, "Full Python runtime identity changed");
  requireThat(completion.freezeSha256 === sha(freezeBytes) && completion.sourceOnlySha256 === sha(sourceBytes), "Trial freeze/input mismatch");
  requireThat(sha(raw) === completion.rawSha256, "Raw receipt hash changed");
  for (const [key, value] of Object.entries(started))
    requireThat(JSON.stringify(completion[key]) === JSON.stringify(value), `Execution identity mismatch ${key}`);
  const start = Date.parse(completion.startedAt), end = Date.parse(completion.completedAt);
  requireThat(Number.isFinite(start) && Number.isFinite(end) && end > start, "Invalid execution timestamps");
  for (const name of ["onnxruntime", "tokenizers", "numpy"])
    requireThat(completion.runtime[name] === freeze.runtime[name], `Trial runtime mismatch ${name}`);
  const receipts = raw.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  requireThat(receipts.length === 525, "Partial trials cannot be scored");
  const rows = [];
  let sourceMessages = 0, indexLatencyMs = 0, returnedSources = 0;
  receipts.forEach((receipt, index) => {
    const gold = evaluation[index], source = sources[index], coordinates = [];
    source.sessions.forEach((session, si) => session.forEach((_, ti) => coordinates.push([si, ti])));
    const count = coordinates.length, cap = Math.min(10, Math.max(0, count - 1));
    requireThat(JSON.stringify(coordinates) === JSON.stringify(gold.coordinates), "Original coordinate map changed");
    requireThat(count === gold.sourceIds.length && new Set(gold.sourceIds).size === count, "Source-ID bijection failed");
    for (const original of [native.perQuestion[index], priorHybrid.perQuestion[index], published.perQuestion[index]])
      requireThat(original.questionId === gold.questionId && original.category === gold.category &&
        JSON.stringify(original.relevantIds) === JSON.stringify(gold.relevantIds), "Frozen native/hybrid/published question-gold parity failed");
    requireThat(receipt.index === index && receipt.sourceMessages === count && receipt.indexedMessages === count && receipt.semanticSources === count,
      "Original/semantic source count or query order changed");
    requireThat(receipt.sourceAudit === true && receipt.effectiveCap === cap, "Source audit or cap invalid");
    requireThat(Array.isArray(receipt.coordinates) && receipt.coordinates.length <= cap, "Output exceeds source-only budget");
    const map = new Map(coordinates.map((coordinate, pos) => [JSON.stringify(coordinate), gold.sourceIds[pos]]));
    const outputKeys = receipt.coordinates.map(coordinate => {
      requireThat(Array.isArray(coordinate) && coordinate.length === 2 && coordinate.every(Number.isInteger), "Invalid source coordinate");
      return JSON.stringify(coordinate);
    });
    requireThat(new Set(outputKeys).size === outputKeys.length && outputKeys.every(key => map.has(key)), "Duplicate/cross-scope output source");
    requireThat(Number.isFinite(receipt.latencyMs) && receipt.latencyMs > 0 && Number.isFinite(receipt.indexLatencyMs) && receipt.indexLatencyMs >= 0,
      "Measured latency is invalid");
    rows.push({ questionId: gold.questionId, category: gold.category, relevantIds: gold.relevantIds,
      retrievedIds: outputKeys.map(key => map.get(key)), latencyMs: receipt.latencyMs });
    sourceMessages += count; indexLatencyMs += receipt.indexLatencyMs; returnedSources += outputKeys.length;
  });
  const result = aggregateMetrics(rows);
  requireThat(result.at10.questionCount === 387 && result.perQuestion.length === 525 && sourceMessages === 24696,
    "Original denominator or message count changed");
  const diagnostic = {};
  for (const [name, predicate] of [["N_gt_10", n => n > 10], ["N_le_10", n => n <= 10]]) {
    const indices = evaluation.map((row, index) => predicate(row.sourceIds.length) ? index : -1).filter(index => index >= 0);
    diagnostic[name] = { inputQuestions: indices.length,
      hybrid: aggregateMetrics(indices.map(index => rows[index])).at10,
      native: aggregateMetrics(indices.map(index => native.perQuestion[index])).at10,
      priorHybrid: aggregateMetrics(indices.map(index => priorHybrid.perQuestion[index])).at10,
      published: aggregateMetrics(indices.map(index => published.perQuestion[index])).at10 };
  }
  const nativeNonRegression = keys.every(key => result.at10[key] >= nativeReport.at10[key]);
  const tolerance = freeze.protocol.fullGateTolerance;
  const hybridImprovementGate = keys.every(key => result.at10[key] >= priorHybridReport.at10[key] - tolerance) &&
    keys.some(key => result.at10[key] > priorHybridReport.at10[key] + tolerance);
  const report = { benchmark: "convomem-retrieval-only", provider: "AI-Memory-Book ConvoMem development-selected hybrid",
    sampledQuestions: 525, scoredQuestions: 387, skippedNoEvidence: 138, sourceMessages,
    topK: 10, effectiveCapPolicy: "min(10,max(0,N-1))", metrics: { at5: result.at5, at10: result.at10 },
    perCategory: result.perCategory, perQuestion: result.perQuestion, latency: result.latency,
    indexLatencyMs, returnedSources, nativeNonRegression, hybridImprovementGate, sourceCountDiagnostic: diagnostic,
    pairedAgainstPriorHybrid: paired(rows, priorHybrid.perQuestion),
    pairedAgainstNative: paired(rows, native.perQuestion), pairedAgainstPublished: paired(rows, published.perQuestion),
    provenance: completion };
  const scored = gzipSync(Buffer.from(JSON.stringify(report) + "\n"), { level: 9, mtime: 0 });
  writeOnce(path.join(dir, "scored.json.gz"), scored);
  const audit = { status: "PASS: all original scopes, inputs, source counts, budgets and official scores verified", trial,
    freezeSha256: sha(freezeBytes), rawSha256: sha(raw), scoredSha256: sha(scored),
    executionId: completion.executionId, pid: completion.pid, startedAt: completion.startedAt, completedAt: completion.completedAt,
    sourceCommit: completion.sourceCommit,
    inputQuestions: 525, scoreableQuestions: 387, sourceMessages,
    nativeNonRegression, hybridImprovementGate, metrics: report.metrics, perCategory: result.perCategory, latency: result.latency,
    indexLatencyMs, durationMs: completion.durationMs, modelLoadMs: completion.modelLoadMs,
    pairedAgainstNative: report.pairedAgainstNative, pairedAgainstPriorHybrid: report.pairedAgainstPriorHybrid, pairedAgainstPublished: report.pairedAgainstPublished,
    sourceCountDiagnostic: diagnostic,
    orderedRankingsSha256: sha(JSON.stringify(rows.map(row => row.retrievedIds))),
    deltaAgainstNative: Object.fromEntries(keys.map(key => [key, result.at10[key] - nativeReport.at10[key]])),
    deltaAgainstPriorHybrid: Object.fromEntries(keys.map(key => [key, result.at10[key] - priorHybridReport.at10[key]])),
    deltaAgainstPublished: Object.fromEntries(keys.map(key => [key, result.at10[key] - publishedReport.at10[key]])) };
  writeOnce(path.join(dir, "audit.json"), JSON.stringify(audit, null, 2) + "\n");
  return audit;
}

if (mode !== "summary") {
  const trial = Number(mode);
  requireThat(Number.isInteger(trial) && trial >= 1 && trial <= 3, "Trial must be 1, 2 or 3");
  if (trial > 1) requireThat(load(path.join(runDirectory, "trial-1/audit.json")).hybridImprovementGate, "Trial 1 failed hybrid improvement continuation gate");
  const audit = auditTrial(trial);
  console.log(JSON.stringify({ trial, nativeNonRegression: audit.nativeNonRegression, hybridImprovementGate: audit.hybridImprovementGate, at10: audit.metrics.at10,
    deltaAgainstPriorHybrid: audit.deltaAgainstPriorHybrid,
    deltaAgainstNative: audit.deltaAgainstNative, deltaAgainstPublished: audit.deltaAgainstPublished }, null, 2));
} else {
  const first = auditTrial(1), count = first.hybridImprovementGate ? 3 : 1;
  if (count === 1) requireThat(!fs.existsSync(path.join(runDirectory, "trial-2")) && !fs.existsSync(path.join(runDirectory, "trial-3")), "Unexpected continuation after a failed gate");
  const trials = [first];
  for (let trial = 2; trial <= count; trial++) trials.push(auditTrial(trial));
  requireThat(new Set(trials.map(row => row.executionId)).size === count && new Set(trials.map(row => row.rawSha256)).size === count,
    "Repeated evidence is not a fresh trial");
  requireThat(new Set(trials.map(row => row.sourceCommit)).size === 1, "Trials did not use one published source commit");
  for (let index = 1; index < trials.length; index++)
    requireThat(Date.parse(trials[index].startedAt) >= Date.parse(first.completedAt), "Repeated trial started before trial1 completed");
  const metrics = {};
  for (const depth of ["at5", "at10"]) {
    metrics[depth] = {};
    for (const key of Object.keys(trials[0].metrics[depth])) {
      const values = trials.map(row => row.metrics[depth][key]), mean = values.reduce((a, b) => a + b, 0) / count;
      metrics[depth][key] = { mean, sampleStandardDeviation: count > 1 ? Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (count - 1)) : null };
    }
  }
  const summary = { status: first.hybridImprovementGate ? "Complete three fresh ConvoMem-specific historical regression trials" : "Stopped after one full trial: predeclared prior-hybrid improvement gate failed",
    freezeSha256: sha(freezeBytes), completedTrials: count, trial1GatePassed: first.hybridImprovementGate, sourceCommit: first.sourceCommit,
    inputQuestions: 525, scoreableQuestions: 387, emptyGoldQuestions: 138, sourceMessages: 24696,
    effectiveCapPolicy: "min(10,max(0,N-1))", nativeReferenceAt10: nativeReport.at10, priorHybridReferenceAt10: priorHybridReport.at10, publishedReferenceAt10: publishedReport.at10,
    metrics, trials, allTrialRankingsIdentical: count > 1 ? new Set(trials.map(row => row.orderedRankingsSha256)).size === 1 : null,
    meanDeltaAgainstNative: Object.fromEntries(keys.map(key => [key, metrics.at10[key].mean - nativeReport.at10[key]])),
    meanDeltaAgainstPriorHybrid: Object.fromEntries(keys.map(key => [key, metrics.at10[key].mean - priorHybridReport.at10[key]])),
    meanDeltaAgainstPublished: Object.fromEntries(keys.map(key => [key, metrics.at10[key].mean - publishedReport.at10[key]])),
    caveats: freeze.protocol };
  writeOnce(path.join(runDirectory, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify({ status: summary.status, metrics: summary.metrics.at10,
    nativeDelta: summary.meanDeltaAgainstNative, priorHybridDelta: summary.meanDeltaAgainstPriorHybrid, publishedDelta: summary.meanDeltaAgainstPublished }, null, 2));
}
