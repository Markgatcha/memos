import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { evaluateQueryAtK, dedupeRankedIds } from "./bench-metrics.ts";

const root = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(root).filter(name => /^full-\d+\.jsonl\.gz$/.test(name)).sort();
const freeze = JSON.parse(fs.readFileSync(path.join(root, "freeze.json"), "utf8"));
const keys = ["hitRate", "evidenceRecall", "allEvidenceRecall", "precision", "mrr", "ndcg"];
const sum = xs => xs.reduce((a, b) => a + b, 0);
const mean = xs => sum(xs) / xs.length;
function aggregate(rows, name) {
  if (rows.some(q => !q.relevantIds.length)) throw Error("Unscorable question");
  const metrics = rows.map(q => evaluateQueryAtK(q.relevantIds, dedupeRankedIds(q.retrievedIds[name]), 20));
  return {questionCount: rows.length, hitCount: sum(metrics.map(q => q.hitRate)),
    allEvidenceCount: sum(metrics.map(q => q.allEvidenceRecall)),
    ...Object.fromEntries(keys.map(k => [k, mean(metrics.map(m => m[k]))])),
    evidenceRecallMicro: sum(metrics.map(m => m.relevantInTop)) / sum(rows.map(q => q.relevantIds.length)),
    precisionMicro: sum(metrics.map(m => m.relevantInTop)) / sum(metrics.map(m => m.scoredDepth))};
}
function latency(rows, key) {
  const values = rows.map(q => q[key]).sort((a,b) => a-b);
  return {mean: mean(values), p50: values[Math.ceil(values.length * .5) - 1], p95: values[Math.ceil(values.length * .95) - 1], total:sum(values)};
}
const runs = files.map(file => {
  const rows = zlib.gunzipSync(fs.readFileSync(path.join(root, file))).toString("utf8").trim().split("\n").map(JSON.parse);
  if (rows.length !== 500 || new Set(rows.map(q => q.questionId)).size !== 500) throw Error("Expected 500 unique questions");
  const names = Object.keys(rows[0].retrievedIds);
  return {file, questions: rows.length, corpusMin: Math.min(...rows.map(q => q.corpusSize)), corpusMax: Math.max(...rows.map(q => q.corpusSize)),
    questionOrderSha256:crypto.createHash("sha256").update(JSON.stringify(rows.map(q => q.questionId))).digest("hex"),
    methods:Object.fromEntries(names.map(name => [name, {
      full:aggregate(rows,name), holdout:aggregate(rows.filter(q=>q.ordinal>=80),name),
      dev:aggregate(rows.filter(q=>q.ordinal<80),name),
      categories:Object.fromEntries([...new Set(rows.map(q=>q.category))].map(category=>[category,aggregate(rows.filter(q=>q.category===category),name)])),
      abstentions:aggregate(rows.filter(q=>q.questionId.endsWith("_abs")),name),
      rankingSha256:crypto.createHash("sha256").update(JSON.stringify(rows.map(q => ({questionId:q.questionId,retrievedIds:q.retrievedIds[name]})))).digest("hex"),
      returnedDepthMin:Math.min(...rows.map(q=>q.retrievedIds[name].length)),returnedDepthMax:Math.max(...rows.map(q=>q.retrievedIds[name].length)),
    }])), timingsMs:{ingestion:latency(rows,"ingestionMs"),native:latency(rows,"nativeMs"),lexicalFeatureExtraction:latency(rows,"featureMs")}};
});
const repeats = Object.fromEntries(["native",freeze.candidateName].map(name=>[name,{
  runs:runs.length,
  identicalRankings:runs.every(r=>r.methods[name].rankingSha256===runs[0].methods[name].rankingSha256),
  metrics:Object.fromEntries(keys.map(key=>{
    const values=runs.map(r=>r.methods[name].full[key]);const avg=values[0]+mean(values.map(v=>v-values[0]));
    return [key,{mean:avg,stddevPopulation:Math.sqrt(mean(values.map(v=>(v-avg)**2)))}];
  }))
}]));
const measurement = {status:"local reproducible measurement; not a public leaderboard rank",mode:"retrieval-only",topK:20,
  methods:{native:"Unchanged MemoryBook.recall over one page per original session, native text backend; up to50 native candidates, top20 distinct session IDs",
    personal:"Optional frozen lexical ranker: normalized session rarity .25, adjacent-message rarity .35, user-message rarity .20, session BM25 .20; no learned model"},
  freeze,sourceEnvironment:JSON.parse(fs.readFileSync(path.join(root,"source-hashes.json"),"utf8")),
  runtimeVerification:fs.existsSync(path.join(root,"runtime-verification.json"))?JSON.parse(fs.readFileSync(path.join(root,"runtime-verification.json"),"utf8")):null,
  limitations:["First80 development prefix contains only single-session-user and multi-session questions.","11 configurations selected on first80; the full500 includes those80. Unseen420 evaluated only after configuration freeze.","Three reruns, when present, verify deterministic repeatability; they are not independent datasets or new validation samples.","Retrieval metrics do not measure answer accuracy or abstention behavior.","Timing is local wall time on a shared host, not comparable hardware performance."],runs,repeats};
fs.writeFileSync(path.join(root,"measurement.json"),JSON.stringify(measurement,null,2)+"\n");
console.log(JSON.stringify({runs:runs.length,full:Object.fromEntries(Object.entries(runs[0].methods).map(([n,r])=>[n,r.full])),abstentionCount:runs[0].methods.native.abstentions.questionCount,repeats}));
