import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { evaluateQueryAtK, dedupeRankedIds } from "./bench-metrics.ts";
import { ROOT, atomicJson, outputPath, readRows, requireCondition } from "./artifact_io.mjs";

const keys = ["hitRate", "evidenceRecall", "allEvidenceRecall", "precision", "mrr", "ndcg"];
const sum = xs => xs.reduce((a, b) => a + b, 0);
const mean = xs => xs.length ? sum(xs) / xs.length : 0;
const ratio = (numerator, denominator) => denominator ? numerator / denominator : 0;
export function aggregate(rows, name) {
  requireCondition(rows.every(q => q.relevantIds.length), "Unscorable question");
  const metrics = rows.map(q => evaluateQueryAtK(q.relevantIds, dedupeRankedIds(q.retrievedIds[name]), 20));
  return {questionCount: rows.length, hitCount: sum(metrics.map(q => q.hitRate)),
    allEvidenceCount: sum(metrics.map(q => q.allEvidenceRecall)),
    ...Object.fromEntries(keys.map(k => [k, mean(metrics.map(m => m[k]))])),
    evidenceRecallMicro: ratio(sum(metrics.map(m => m.relevantInTop)), sum(rows.map(q => q.relevantIds.length))),
    precisionMicro: ratio(sum(metrics.map(m => m.relevantInTop)), sum(metrics.map(m => m.scoredDepth)))};
}
function latency(rows, key) {
  const values = rows.map(q => q[key]).sort((a,b) => a-b);
  requireCondition(values.every(v => Number.isFinite(v) && v >= 0), `Invalid timing: ${key}`);
  return {mean: mean(values), p50: values[Math.ceil(values.length * .5) - 1] ?? 0,
    p95: values[Math.ceil(values.length * .95) - 1] ?? 0, total:sum(values)};
}
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function main() {
  const args = process.argv.slice(2), files = [];
  let output, runtime;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--output" || args[i] === "--runtime") {
      const option = args[i], value = args[++i];
      requireCondition(value && !value.startsWith("--"), `Missing value: ${option}`);
      if (option === "--output") { requireCondition(output === undefined, "Duplicate output option"); output = value; }
      else { requireCondition(runtime === undefined, "Duplicate runtime option"); runtime = value; }
    } else { requireCondition(!args[i].startsWith("--"), `Unknown option: ${args[i]}`); files.push(args[i]); }
  }
  requireCondition(output && files.length > 0, "Usage: node summarize.mjs --output NEW_MEASUREMENT.json [--runtime RUNTIME.json] RUN1.jsonl.gz RUN2.jsonl.gz ...");
  const allInputs = runtime ? [...files, runtime] : files;
  output = outputPath(output, allInputs);
  requireCondition(files.every(file => fs.realpathSync(path.dirname(path.resolve(file))) === fs.realpathSync(path.dirname(output))), "Run receipts and measurement must share an output directory");
  const identities = files.map(file => { const stat = fs.statSync(file); return `${stat.dev}:${stat.ino}`; });
  requireCondition(new Set(identities).size === files.length, "Duplicate/aliased run inputs");
  requireCondition(new Set(files.map(file => path.basename(file))).size === files.length, "Run filenames must be distinct");
  const freeze = JSON.parse(fs.readFileSync(path.join(ROOT, "freeze.json"), "utf8"));
  const names = ["native", freeze.candidateName];
  let sourceDigest;
  const runs = files.map(file => {
    const rows = readRows(file);
    requireCondition(rows.length === 500, "Expected500 unique questions per complete run");
    requireCondition(rows.filter(q => q.questionId.endsWith("_abs")).length === 30, "Expected30 original abstention questions");
    requireCondition(JSON.stringify(Object.keys(rows[0].retrievedIds).sort()) === JSON.stringify([...names].sort()), "Expected frozen native and lexical methods");
    requireCondition(rows.every((q,i) => q.ordinal === i && Number.isInteger(q.corpusSize) && q.corpusSize > 20), "Invalid original question order or corpus size");
    const currentSource = digest(rows.map(q => ({ordinal:q.ordinal,questionId:q.questionId,category:q.category,relevantIds:q.relevantIds,corpusSize:q.corpusSize})));
    if (sourceDigest === undefined) sourceDigest = currentSource;
    requireCondition(currentSource === sourceDigest, "Question sources differ across runs");
    return {file:path.basename(file), questions:rows.length,
      corpusMin:Math.min(...rows.map(q => q.corpusSize)), corpusMax:Math.max(...rows.map(q => q.corpusSize)),
      questionOrderSha256:digest(rows.map(q => q.questionId)),
      methods:Object.fromEntries(names.map(name => [name, {
        full:aggregate(rows,name), holdout:aggregate(rows.filter(q=>q.ordinal>=80),name),
        dev:aggregate(rows.filter(q=>q.ordinal<80),name),
        categories:Object.fromEntries([...new Set(rows.map(q=>q.category))].map(category=>[category,aggregate(rows.filter(q=>q.category===category),name)])),
        abstentions:aggregate(rows.filter(q=>q.questionId.endsWith("_abs")),name),
        rankingSha256:digest(rows.map(q => ({questionId:q.questionId,retrievedIds:q.retrievedIds[name]}))),
        returnedDepthMin:Math.min(...rows.map(q=>q.retrievedIds[name].length)),returnedDepthMax:Math.max(...rows.map(q=>q.retrievedIds[name].length)),
      }])), timingsMs:{ingestion:latency(rows,"ingestionMs"),native:latency(rows,"nativeMs"),lexicalFeatureExtraction:latency(rows,"featureMs")}};
  });
  const repeats = Object.fromEntries(names.map(name=>[name,{
    runs:runs.length,
    identicalRankings:runs.every(r=>r.methods[name].rankingSha256===runs[0].methods[name].rankingSha256),
    metrics:Object.fromEntries(keys.map(key=>{
      const values=runs.map(r=>r.methods[name].full[key]);const avg=values[0]+mean(values.map(v=>v-values[0]));
      return [key,{mean:avg,stddevPopulation:Math.sqrt(mean(values.map(v=>(v-avg)**2)))}];
    }))
  }]));
  const measurement = {status:"local reproducible measurement; not a public leaderboard rank",mode:"retrieval-only",topK:20,
    methods:{native:"Unchanged MemoryBook.recall over one page per nonempty original session occurrence; recall returns at most50 pages, followed by top20 distinct original session IDs. This is not a bound on internal retrieval pools.",
      personal:"Optional frozen lexical ranker: normalized session rarity .25, adjacent-message rarity .35, user-message rarity .20, session BM25 .20; no learned model"},
    freeze,sourceEnvironment:JSON.parse(fs.readFileSync(path.join(ROOT,"source-hashes.json"),"utf8")),
    runtimeVerification:runtime ? JSON.parse(fs.readFileSync(runtime,"utf8")) : null,
    packagingProvenance:JSON.parse(fs.readFileSync(path.join(ROOT,"packaging-provenance.json"),"utf8")),
    limitations:["First80 development prefix contains only single-session-user and multi-session questions.","11 configurations selected on first80; the full500 includes those80. Unseen420 evaluated only after configuration freeze.","Reruns verify deterministic repeatability; they are not independent datasets or new validation samples.","Retrieval metrics do not measure answer accuracy or abstention behavior.","Timing is local wall time on a shared host, not comparable hardware performance."],runs,repeats};
  atomicJson(output,measurement,allInputs);
  console.log(JSON.stringify({runs:runs.length,full:Object.fromEntries(Object.entries(runs[0].methods).map(([n,r])=>[n,r.full])),abstentionCount:runs[0].methods.native.abstentions.questionCount,repeats}));
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) main();
