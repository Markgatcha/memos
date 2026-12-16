import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL,fileURLToPath} from 'node:url';
const B='/workspace/scratch/16a01906cc3e';
const R=path.join(B,'AI-Memory-Book'), C=path.join(B,'r5-convomem-inputs'), O=path.join(B,'r5-portable-run');
const Q=path.join(R,'benchmarks/reports/round5-20261211/convomem-quality');
const checks=[];
function check(v,name){assert.ok(v,name);checks.push({name,passed:true});}
function eq(a,b,name){assert.deepStrictEqual(a,b,name);checks.push({name,passed:true});}
function sha(b){return createHash('sha256').update(b).digest('hex');}
function read(f){return fs.readFileSync(f);}
function load(f){return JSON.parse(read(f));}
function gz(f){return JSON.parse(gunzipSync(read(f)));}
function hashFile(f){const b=read(f);return{path:f,bytes:b.length,sha256:sha(b)};}
function isEqual(a,b){try{assert.deepStrictEqual(a,b);return true;}catch{return false;}}
const parent=load(path.join(Q,'full-freeze.json')),manifest=load(path.join(Q,'portable/portable-freeze.json'));
const execution=load(path.join(O,'portable-execution.json')),completion=load(path.join(O,'completion.json'));
const runtime=load(path.join(Q,'portable-validation/independent-audit/runtime-independent.json'));
check(runtime.passed===true&&runtime.modelInferenceCalls===0&&runtime.sourceQueriesExecuted===0,'Independent runtime audit passed with zero model or retrieval calls');
const parentCommit='33b2dd402067dbedc42658830634a81fb6a18f99', wrapperCommit='8916d41abbe2022cbfa9bc631e580a66fbb230b9';
const parentFreeze='5bb2a941570d6f6a914fc8b663205eebd62b43c501c1069d8350282bb201384c',portableFreeze='39b2c2309188dc437617f9ea34c637e6674ed1b69d98240e22ee37ca16672f6e';
eq(execution.parentSourceCommit,parentCommit,'Parent science commit');eq(execution.portableSourceCommit,wrapperCommit,'Published wrapper commit');
eq(execution.parentFreezeSha256,parentFreeze,'Parent freeze identity');eq(execution.portableFreezeSha256,portableFreeze,'Portable freeze identity');
eq(execution.sourceBaseCommit,parent.sourceBaseCommit,'Unchanged scientific base');
check(execution.strictParentRuntimeExecution===false,'Separate-runtime boundary explicit');
eq(execution.selection,parent.selection,'Unchanged selection');eq(execution.models,parent.models,'Unchanged models');
eq(execution.parentPublishedFilesVerified,63,'All 63 published science and freeze files verified by execution');
eq(runtime.portableExecutionSha256,sha(read(path.join(O,'portable-execution.json'))),'Independent runtime binds actual execution bytes');
eq(runtime.runtimeFilesSha256,execution.runtimeFilesSha256,'Independent runtime binds file manifest');
eq(runtime.actualRuntime,execution.actualRuntime,'Independent actual runtime equals initial execution receipt');
eq(runtime.runtimeDifferencesFromParent,execution.runtimeDifferencesFromParent,'Independent runtime difference comparison equals disclosure');
check(execution.modelLoadMs>0&&Number.isFinite(execution.modelLoadMs),'Actual model-load observation retained');
check(typeof execution.executionId==='string'&&/^[0-9a-f-]{36}$/.test(execution.executionId),'Fresh execution identity');
check(Date.parse(manifest.createdAt)<Date.parse(execution.startedAt),'Portable freeze predates execution');
eq(completion.executionId,execution.executionId,'Completion execution ID');eq(completion.startedAt,execution.startedAt,'Completion start identity');
eq(completion.portableExecutionSha256,sha(read(path.join(O,'portable-execution.json'))),'Completion binds execution receipt');
eq(completion.parentFreezeSha256,parentFreeze,'Completion parent freeze');eq(completion.portableFreezeSha256,portableFreeze,'Completion portable freeze');
check(Date.parse(completion.completedAt)>Date.parse(execution.startedAt)&&completion.durationMs>0&&Number.isFinite(completion.durationMs),'Actual positive completed duration');
const raw=read(path.join(O,'retrieval.jsonl'));eq(completion.rawSha256,sha(raw),'Completion binds all raw retrieval bytes');
check(raw.toString('utf8').endsWith('\n'),'Raw JSONL finishes with complete newline');
const raws=raw.toString('utf8').trimEnd().split('\n').map(JSON.parse);
const sourceBytes=read(path.join(C,'source-only.json')),evaluationBytes=read(path.join(C,'evaluation-only.json'));
eq(sha(sourceBytes),parent.inputs.sourceOnly.sha256,'Original source-only input hash');
eq(sha(evaluationBytes),parent.inputs.evaluationOnly.sha256,'Original evaluation-only input hash');
const source=JSON.parse(sourceBytes),gold=JSON.parse(evaluationBytes);
eq([source.length,gold.length,raws.length,execution.inputQuestions,completion.inputQuestions],[525,525,525,525,525],'Complete 525-input population');
const metricFile=path.join(C,'official/scripts/lib/bench-metrics.ts');
eq(sha(read(metricFile)),'b057679e1e1b1376605f3ee3dd01b4881f134869fc70c4534469680546581dd8','Exact original official metric');
const {aggregateMetrics}=await import(pathToFileURL(metricFile));
check(Number(process.versions.node.split('.')[0])===24,'Original official metric evaluated with Node 24');
let sourceMessages=0,indexLatencyMs=0,returnedSources=0;
const coordinateMaps=[],scopes=[],capHistogram={};
for(let i=0;i<source.length;i++){
 const s=source[i],g=gold[i];
 eq(Object.keys(s).sort(),['question','sessions'],'Source-only schema at '+i);
 check(typeof s.question==='string'&&Array.isArray(s.sessions),'Original query and sessions shape at '+i);
 const coords=[];
 for(let si=0;si<s.sessions.length;si++){
  check(Array.isArray(s.sessions[si]),'Session list at '+i+':'+si);
  for(let ti=0;ti<s.sessions[si].length;ti++){
   eq(Object.keys(s.sessions[si][ti]).sort(),['speaker','text'],'Original message-only schema at '+i+':'+si+':'+ti);
   check(typeof s.sessions[si][ti].speaker==='string'&&typeof s.sessions[si][ti].text==='string','Message values are original text at '+i+':'+si+':'+ti);
   coords.push([si,ti]);
  }
 }
 eq(coords,g.coordinates,'Complete original session/turn coordinates at '+i);
 eq(g.sourceIds.length,coords.length,'Source-ID mapping cardinality at '+i);
 check(new Set(g.sourceIds).size===coords.length,'Unique original source IDs at '+i);
 const map=new Map(coords.map((c,k)=>[JSON.stringify(c),g.sourceIds[k]]));
 coordinateMaps.push(map);scopes.push(coords.length);
}
function reconstruct(rawRows,label){
 eq(rawRows.length,525,label+' has all 525 query receipts');
 let countTotal=0,indexMs=0,returned=0;
 const rows=rawRows.map((r,i)=>{
  const count=scopes[i],cap=Math.min(10,Math.max(0,count-1)),m=coordinateMaps[i],g=gold[i];
  eq(r.index,i,label+' positional identity '+i);
  eq([r.sourceMessages,r.indexedMessages,r.semanticSources],[count,count,count],label+' full indexed and semantic sources '+i);
  check(r.sourceAudit===true,label+' source audit flag '+i);eq(r.effectiveCap,cap,label+' original N-1 cap '+i);
  check(Array.isArray(r.coordinates)&&r.coordinates.length<=cap,label+' output budget '+i);
  const keys=r.coordinates.map(c=>{check(Array.isArray(c)&&c.length===2&&c.every(Number.isInteger),label+' integer original coordinate '+i);return JSON.stringify(c);});
  check(new Set(keys).size===keys.length&&keys.every(k=>m.has(k)),label+' unique within-scope coordinates '+i);
  check(Number.isFinite(r.latencyMs)&&r.latencyMs>0&&Number.isFinite(r.indexLatencyMs)&&r.indexLatencyMs>=0,label+' finite observed latencies '+i);
  countTotal+=count;indexMs+=r.indexLatencyMs;returned+=keys.length;
  return{questionId:g.questionId,category:g.category,relevantIds:g.relevantIds,retrievedIds:keys.map(k=>m.get(k)),latencyMs:r.latencyMs};
 });
 eq(countTotal,24696,label+' complete original message population');
 return{rows,indexMs,returned};
}
const mapped=reconstruct(raws,'portable');const rows=mapped.rows;
sourceMessages=scopes.reduce((a,b)=>a+b,0);indexLatencyMs=mapped.indexMs;returnedSources=mapped.returned;
for(const n of scopes){const cap=Math.min(10,Math.max(0,n-1));capHistogram[cap]=(capHistogram[cap]||0)+1;}
eq([execution.sourceMessages,completion.sourceMessages,sourceMessages],[24696,24696,24696],'All 24696 original messages retained');
const score=aggregateMetrics(rows);
eq([score.perQuestion.length,score.at10.questionCount,score.at5.questionCount,rows.filter(r=>r.relevantIds.length===0).length],[525,387,387,138],'Original 387 scoreable and 138 empty-evidence denominator');
const expectedReport={benchmark:'convomem-retrieval-only',provider:'AI-Memory-Book separately recorded portable replay',sampledQuestions:525,scoredQuestions:387,skippedNoEvidence:138,sourceMessages,topK:10,effectiveCapPolicy:'min(10,max(0,N-1))',metrics:{at5:score.at5,at10:score.at10},perCategory:score.perCategory,perQuestion:score.perQuestion,latency:score.latency,indexLatencyMs,returnedSources,provenance:completion,portableExecutionSha256:sha(read(path.join(O,'portable-execution.json')))};
const report=gz(path.join(O,'portable-scored.json.gz'));
eq(report,expectedReport,'Entire saved portable scored object independently reconstructed from raw coordinates and unchanged official metric');
const quality=v=>({metrics:{at5:v.at5,at10:v.at10},perCategory:v.perCategory,perQuestion:v.perQuestion.map(({latencyMs,...rest})=>rest)});
const comparisons=[],details=[],rankings=[],executionIds=[];
eq(manifest.referenceTrials,[1,2,3],'Compare every original trial without selecting best');
for(const trial of manifest.referenceTrials){
 const d=path.join(Q,'full-regression','trial-'+trial), reference=gz(path.join(d,'scored.json.gz'));
 const priorRawBytes=read(path.join(d,'retrieval.jsonl')),priorRaw=priorRawBytes.toString('utf8').trimEnd().split('\n').map(JSON.parse),priorCompletion=load(path.join(d,'completion.json')),priorStarted=load(path.join(d,'started.json')),priorAudit=load(path.join(d,'audit.json'));
 for(const name of ['started.json','completion.json','retrieval.jsonl','audit.json','scored.json.gz']){
  const file=path.join(d,name),pin=manifest.referenceFiles['trial-'+trial+'/'+name],bytes=read(file);
  eq({bytes:bytes.length,sha256:sha(bytes)},pin,'Frozen trial '+trial+' '+name);
 }
 eq(priorCompletion.sourceCommit,parentCommit,'Original trial '+trial+' scientific source');eq(priorCompletion.freezeSha256,parentFreeze,'Original trial '+trial+' freeze');
 eq(priorCompletion.rawSha256,sha(priorRawBytes),'Original trial '+trial+' raw binding');eq(priorAudit.rawSha256,sha(priorRawBytes),'Original trial '+trial+' audit raw binding');
 eq(priorCompletion.executionId,priorStarted.executionId,'Original trial '+trial+' execution binding');
 check(priorCompletion.executionId!==execution.executionId,'Separate portable execution from original trial '+trial);
 executionIds.push(priorCompletion.executionId);
 eq(reference.provenance,priorCompletion,'Original trial '+trial+' scored provenance');
 const originalMapped=reconstruct(priorRaw,'original trial '+trial),originalScore=aggregateMetrics(originalMapped.rows);
 eq(reference.metrics,{at5:originalScore.at5,at10:originalScore.at10},'Original trial '+trial+' complete at5/at10 original metric recomputation');
 eq(reference.perCategory,originalScore.perCategory,'Original trial '+trial+' complete category recomputation');
 eq(reference.perQuestion,originalScore.perQuestion,'Original trial '+trial+' complete per-question recomputation');
 eq(reference.latency,originalScore.latency,'Original trial '+trial+' latency recomputation');
 eq(reference.indexLatencyMs,originalMapped.indexMs,'Original trial '+trial+' indexing latency recomputation');
 eq(reference.returnedSources,originalMapped.returned,'Original trial '+trial+' returned-source count recomputation');
 const changed=[],first5Changed=[],qualityChanged=[];
 const ranked=originalMapped.rows.map(r=>r.retrievedIds);rankings.push(ranked);
 rows.forEach((r,i)=>{
  if(!isEqual(r.retrievedIds,ranked[i]))changed.push({index:i,questionId:r.questionId});
  if(!isEqual(r.retrievedIds.slice(0,5),ranked[i].slice(0,5)))first5Changed.push({index:i,questionId:r.questionId});
  const {latencyMs:cl,...cq}=score.perQuestion[i],{latencyMs:pl,...pq}=originalScore.perQuestion[i];
  if(!isEqual(cq,pq))qualityChanged.push({index:i,questionId:r.questionId,portable:cq,original:pq});
 });
 comparisons.push({trial,originalExecutionId:priorCompletion.executionId,orderedRankingsIdentical:changed.length===0,changedQuestionCount:changed.length,changedQuestions:changed,allOfficialQualityFieldsIdentical:isEqual(quality(score),quality(originalScore)),metricDeltaAt10:Object.fromEntries(Object.keys(score.at10).map(k=>[k,score.at10[k]-originalScore.at10[k]]))});
 details.push({trial,fullOrderedListsCompared:525,scoreableOrderedListsCompared:387,emptyEvidenceOrderedListsCompared:138,rawMappedScoresRecomputed:true,firstFiveOrderedPrefixEqualCount:525-first5Changed.length,firstFiveChanged:first5Changed,qualityChangedQuestionCount:qualityChanged.length,qualityChangedQuestions:qualityChanged,metricDeltaAt5:Object.fromEntries(Object.keys(score.at5).map(k=>[k,score.at5[k]-originalScore.at5[k]])),originalRawSha256:sha(priorRawBytes),originalScoredSha256:sha(read(path.join(d,'scored.json.gz')))});
}
check(new Set(executionIds).size===3,'Three distinct original frozen executions retained');
const allRanks=comparisons.every(c=>c.orderedRankingsIdentical),allQuality=comparisons.every(c=>c.allOfficialQualityFieldsIdentical);
const expectedAudit={status:allRanks&&allQuality?'OBSERVED_PORTABLE_PARITY_ON_ALL_ORIGINAL_INPUTS':'VALID_PORTABLE_REPLAY_WITH_RETAINED_DIFFERENCES',scientificIntegrityPassed:true,countsTowardOriginalFrozenTrials:false,originalFrozenTrialCount:3,parentSourceCommit:parentCommit,parentFreezeSha256:parentFreeze,sourceBaseCommit:parent.sourceBaseCommit,portableSourceCommit:wrapperCommit,portableFreezeSha256:portableFreeze,portableExecutionSha256:sha(read(path.join(O,'portable-execution.json'))),runtimeFilesSha256:execution.runtimeFilesSha256,rawSha256:sha(raw),scoredSha256:sha(read(path.join(O,'portable-scored.json.gz'))),inputQuestions:525,scoreableQuestions:387,emptyGoldQuestions:138,sourceMessages,actualRuntimeRehashed:true,runtimeValidation:{status:'Actual installed runtime independently rehashed without model inference',portableExecutionSha256:sha(read(path.join(O,'portable-execution.json'))),runtimeFilesSha256:execution.runtimeFilesSha256},runtimeDifferencesFromParent:execution.runtimeDifferencesFromParent,originalTrialsHaveIdenticalOrderedRankings:rankings.every(r=>isEqual(r,rankings[0])),orderedRankingParityAcrossAllThree:allRanks,officialQualityParityAcrossAllThree:allQuality,comparisons,metrics:expectedReport.metrics,perCategory:score.perCategory,latency:score.latency,indexLatencyMs,durationMs:completion.durationMs,modelLoadMs:execution.modelLoadMs,validatorRuntime:{node:process.version,platform:process.platform,architecture:process.arch},caveats:['All 525 inputs were previously exposed public examples; this is historical replay.','Matching complete ranks and scores on these inputs does not establish logit identity or behavior on new inputs.','Runtime/latency/provenance differences are recorded separately; no controlled speed or original-runtime equivalence claim.']};
eq(load(path.join(O,'portable-audit.json')),expectedAudit,'Entire portable validator audit independently reconstructed, including every comparison and actual-runtime binding');
const previousHybrid=gz(path.join(R,'benchmarks/reports/round4-20261211/convomem/hybrid-transfer/trial-1/scored.json.gz'));
const oldFirst5Changed=rows.flatMap((r,i)=>isEqual(r.retrievedIds.slice(0,5),previousHybrid.perQuestion[i].retrievedIds.slice(0,5))?[]:[{index:i,questionId:r.questionId}]);
const outputFiles=fs.readdirSync(O).filter(n=>fs.statSync(path.join(O,n)).isFile()).sort().map(n=>hashFile(path.join(O,n)));
const result={passed:true,status:allRanks&&allQuality?'PASS_INDEPENDENT_PORTABLE_PARITY_AUDIT':'PASS_SCIENTIFIC_INTEGRITY_WITH_RETAINED_PORTABLE_DIFFERENCES',checkedAt:new Date().toISOString(),method:'Separate Node process imports the exact original official metric, reconstructs all source-ID lists from original session/turn coordinates, reproduces the entire saved portable scored object and validator audit, and recomputes every raw original trial with no model inference.',auditCodeSha256:sha(read(fileURLToPath(import.meta.url))),modelInferenceCalls:0,sourceQueriesExecuted:0,executionId:execution.executionId,portableSourceCommit:wrapperCommit,parentSourceCommit:parentCommit,fullFreezeSha256:parentFreeze,portableFreezeSha256:portableFreeze,countsTowardOriginalFrozenTrials:false,originalFrozenTrialCount:3,portableReplayCountAudited:1,completePortableScoredObjectEqual:true,completePortableValidatorAuditEqual:true,metrics:expectedReport.metrics,perCategory:score.perCategory,sourcePopulation:{inputQuestions:525,scoreableQuestions:387,emptyEvidenceQuestions:138,sourceMessages,minimumSources:Math.min(...scopes),maximumSources:Math.max(...scopes),capHistogram,returnedSources,scopeCoordinateBijectionsVerified:525,rawOrderedOriginalPositionsVerified:525},allThreeOrderedRankingParity:allRanks,allThreeOfficialQualityParity:allQuality,comparisons,detailedComparisons:details,previousHybridFirstFiveDiagnostic:{source:'round4-20261211/convomem/hybrid-transfer/trial-1/scored.json.gz',comparedInputs:525,equalPrefixCount:525-oldFirst5Changed.length,changed:oldFirst5Changed,allAt5MetricsIdentical:isEqual(score.at5,previousHybrid.metrics.at5),purpose:'Descriptive check of actual protected baseline prefixes; not a new promotion gate and no new inference.'},actualRuntime:runtime.actualRuntime,runtimeDifferencesFromParent:execution.runtimeDifferencesFromParent,executionObservations:{startedAt:execution.startedAt,completedAt:completion.completedAt,durationMs:completion.durationMs,modelLoadMs:execution.modelLoadMs,latency:score.latency,indexLatencyMs,notControlledPerformanceComparison:true},officialMetric:hashFile(metricFile),nodeRuntime:{node:process.version,platform:process.platform,architecture:process.arch},outputFiles,checkCount:checks.length,checksSummary:{allPassed:true,failureBehavior:'Stops immediately on the first failed invariant; executed checker source is separately hashed.'},limitations:['One replay in a separately rebuilt environment on the same host; not a cross-host validation.','All 525 inputs were previously exposed; no held-out or unseen-input claim.','All ordered ranks and official quality fields are compared, but equality does not prove identical floating point logits.','Parent and portable runtime identities are separate. The original frozen trial count remains three.','Timing reflects this actual execution without a controlled speed comparison.']};
console.log(JSON.stringify(result,null,2));
