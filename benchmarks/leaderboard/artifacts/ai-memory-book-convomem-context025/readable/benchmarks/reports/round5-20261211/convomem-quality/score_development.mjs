/** Unchanged official scorer, frozen dev partition and fixed candidate selection. */
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath,pathToFileURL} from "node:url";
import {gzipSync,gunzipSync} from "node:zlib";
const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(here,"../../../..");
function requireThat(value,reason){if(!value)throw new Error(reason);}
function sha(raw){return createHash("sha256").update(raw).digest("hex");}
function load(file){return JSON.parse(fs.readFileSync(file));}
function writeOnce(file,data){
  if(fs.existsSync(file))requireThat(fs.readFileSync(file).equals(Buffer.from(data)),"Existing evidence differs: "+file);
  else fs.writeFileSync(file,data,{flag:"wx"});
}
requireThat(process.argv.length===6,"Usage: node score_development.mjs CACHE FREEZE RANKINGS OUTPUT_DIRECTORY");
const cache=path.resolve(process.argv[2]),freezePath=path.resolve(process.argv[3]);
const ranksPath=path.resolve(process.argv[4]),output=path.resolve(process.argv[5]);
requireThat(!fs.existsSync(output),"Use a fresh scoring output directory");
const frozenBytes=fs.readFileSync(freezePath),freeze=JSON.parse(frozenBytes);
requireThat(freeze.variant==="convomem-quality-development","Wrong development freeze");
for(const [rel,expected] of Object.entries(freeze.sourceHashes))
  requireThat(sha(fs.readFileSync(path.join(root,rel)))===expected,"Frozen source changed: "+rel);
for(const [rel,expected] of Object.entries(freeze.referenceFiles))
  requireThat(sha(fs.readFileSync(path.join(root,rel)))===expected,"Preserved reference changed: "+rel);
const sourceBytes=fs.readFileSync(path.join(cache,"source-only.json"));
const evaluationBytes=fs.readFileSync(path.join(cache,"evaluation-only.json"));
requireThat(sha(sourceBytes)===freeze.inputs.sourceOnly.sha256,"Source-only identity changed");
requireThat(sha(evaluationBytes)===freeze.inputs.evaluationOnly.sha256,"Evaluator identity changed");
const sources=JSON.parse(sourceBytes),evaluation=JSON.parse(evaluationBytes);
requireThat(sources.length===525&&evaluation.length===525,"Original full inputs changed");
const manifestBytes=fs.readFileSync(path.join(cache,"source-manifest.json"));
requireThat(sha(manifestBytes)===freeze.inputs.sourceManifestSha256,"Source manifest changed");
const manifest=JSON.parse(manifestBytes);
for(const [rel,pin] of Object.entries(manifest.officialFiles)){
 const raw=fs.readFileSync(path.join(cache,"official",rel));
 requireThat(raw.length===pin.bytes&&sha(raw)===pin.sha256,"Official source/reference changed: "+rel);
}
const {aggregateMetrics,evaluateQueryAtK}=await import(pathToFileURL(path.join(cache,"official/scripts/lib/bench-metrics.ts")));
const rankings=load(ranksPath),indices=freeze.developmentIndices;
requireThat(rankings.freezeSha256===sha(frozenBytes)&&rankings.sourceOnlySha256===sha(sourceBytes),"Rankings identity differs");
requireThat(indices.length===105&&rankings.inputQuestions===105,"Complete105 dev population required");
requireThat(JSON.stringify(Object.keys(rankings.candidates))===JSON.stringify(freeze.candidates.map(c=>c.name)),"Candidate set/order changed");
const metrics=["hitRate","evidenceRecall","allEvidenceRecall"];
const allRows={},reports={},selectionRows=[];
fs.mkdirSync(output,{recursive:false});
for(const candidate of freeze.candidates){
 const records=rankings.candidates[candidate.name];
 requireThat(records.length===105&&JSON.stringify(records.map(r=>r.index))===JSON.stringify(indices),"Missing/reordered dev candidate rows");
 let messages=0;
 const rows=records.map((receipt,position)=>{
  const index=indices[position],source=sources[index],gold=evaluation[index],coordinates=[];
  source.sessions.forEach((s,si)=>s.forEach((_,ti)=>coordinates.push([si,ti])));
  requireThat(JSON.stringify(coordinates)===JSON.stringify(gold.coordinates),"Original evaluator coordinate map changed");
  requireThat(coordinates.length===gold.sourceIds.length&&new Set(gold.sourceIds).size===coordinates.length,"Original source-ID bijection changed");
  const count=coordinates.length,cap=Math.min(10,Math.max(0,count-1));
  requireThat(receipt.sourceMessages===count&&receipt.effectiveCap===cap&&receipt.sourceAudit===true,"Source/cap receipt changed");
  const mapping=new Map(coordinates.map((p,i)=>[JSON.stringify(p),gold.sourceIds[i]]));
  requireThat(Array.isArray(receipt.coordinates)&&receipt.coordinates.length<=cap,"Over-budget output");
  const keys=receipt.coordinates.map(p=>{
   requireThat(Array.isArray(p)&&p.length===2&&p.every(Number.isInteger),"Invalid coordinate");
   return JSON.stringify(p);
  });
  requireThat(new Set(keys).size===keys.length&&keys.every(k=>mapping.has(k)),"Duplicate/cross-scope output");
  messages+=count;
  return {questionId:gold.questionId,category:gold.category,relevantIds:gold.relevantIds,retrievedIds:keys.map(k=>mapping.get(k))};
 });
 const score=aggregateMetrics(rows);
 requireThat(score.perQuestion.length===105&&messages===freeze.developmentSourceMessages,"Dev input or source denominator changed");
 allRows[candidate.name]=rows;reports[candidate.name]=score;
 const report={candidate,sourceMessages:messages,inputQuestions:105,scoreableQuestions:score.at10.questionCount,
   emptyGoldQuestions:rows.filter(r=>!r.relevantIds.length).length,perCandidateLatencyMeasured:false,
   latencyNote:"No candidate latency supplied; official scorer's zero default is unmeasured, not actual zero time.",
   officialScore:score,freezeSha256:sha(frozenBytes),rankingsSha256:sha(fs.readFileSync(ranksPath))};
 writeOnce(path.join(output,candidate.name+".json.gz"),gzipSync(Buffer.from(JSON.stringify(report)+"\n"),{level:9,mtime:0}));
 const control=reports.control;
 const passing=candidate.name!=="control"&&metrics.every(k=>score.at10[k]>=control.at10[k]-1e-12)&&metrics.some(k=>score.at10[k]>control.at10[k]+1e-12);
 const paired={};
 for(const key of metrics)paired[key]={wins:0,losses:0,ties:0};
 rows.forEach((row,i)=>{
  if(!row.relevantIds.length)return;
  const a=evaluateQueryAtK(row.relevantIds,row.retrievedIds,10);
  const b=evaluateQueryAtK(allRows.control[i].relevantIds,allRows.control[i].retrievedIds,10);
  for(const key of metrics)paired[key][a[key]>b[key]?"wins":a[key]<b[key]?"losses":"ties"]++;
 });
 selectionRows.push({name:candidate.name,selection:candidate.selection,at10:score.at10,perCategory:score.perCategory,
  gatePassed:passing,distanceToControl:candidate.distanceToControl,tieOrder:candidate.tieOrder,pairedAgainstControl:paired,
  scoredSha256:sha(fs.readFileSync(path.join(output,candidate.name+".json.gz")))});
}
const eligible=selectionRows.filter(r=>r.gatePassed).sort((a,b)=>
 b.at10.allEvidenceRecall-a.at10.allEvidenceRecall || b.at10.evidenceRecall-a.at10.evidenceRecall ||
 b.at10.hitRate-a.at10.hitRate || a.distanceToControl-b.distanceToControl || a.tieOrder-b.tieOrder);
const previous=load(path.join(root,"benchmarks/reports/round4-20261211/convomem/hybrid-transfer/summary.json"));
const old=JSON.parse(gunzipSync(fs.readFileSync(path.join(root,"benchmarks/reports/round4-20261211/convomem/hybrid-transfer/trial-1/scored.json.gz"))));
const oldDev=indices.map(i=>old.perQuestion[i]);
for(let i=0;i<indices.length;i++)requireThat(oldDev[i].questionId===allRows.control[i].questionId&&
 JSON.stringify(oldDev[i].relevantIds)===JSON.stringify(allRows.control[i].relevantIds),"Historical question/gold parity changed");
const oldScore=aggregateMetrics(oldDev);
const summary={status:eligible.length?"Development gate passed; full regression NOT YET RUN":"Rejected all six candidates at the fixed development gate",
 freezeSha256:sha(frozenBytes),rankingsSha256:sha(fs.readFileSync(ranksPath)),inputQuestions:105,
 scoreableQuestions:reports.control.at10.questionCount,emptyGoldQuestions:105-reports.control.at10.questionCount,
 sourceMessages:freeze.developmentSourceMessages,allCandidates:selectionRows,passingCandidates:eligible.map(r=>r.name),
 selected:eligible[0]??null,historicalReferenceDevAt10:oldScore.at10,
 currentControlMatchesHistoricalRankings:JSON.stringify(allRows.control.map(r=>r.retrievedIds))===JSON.stringify(oldDev.map(r=>r.retrievedIds)),
 originalFullReferenceAt10:previous.metrics.at10,
 caveats:freeze.protocol,fullEvaluationStarted:false};
writeOnce(path.join(output,"summary.json"),JSON.stringify(summary,null,2)+"\n");
console.log(JSON.stringify({status:summary.status,input:105,scoreable:summary.scoreableQuestions,
 selected:summary.selected?.name??null,results:selectionRows.map(r=>({name:r.name,at10:r.at10,gatePassed:r.gatePassed}))},null,2));
