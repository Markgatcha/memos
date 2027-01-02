/** Offline portable audit: actual runtime rehash, original metric, all three references. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {gunzipSync,gzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
requireThat(Number(process.versions.node.split('.')[0])===24,'Original metric runtime requires Node 24');
const here=path.dirname(fileURLToPath(import.meta.url));
const wrapperRoot=path.resolve(here,'../../../../..');
const parentCommit='33b2dd402067dbedc42658830634a81fb6a18f99';
const parentFreezeSha='5bb2a941570d6f6a914fc8b663205eebd62b43c501c1069d8350282bb201384c';
const parentRel='benchmarks/reports/round5-20261211/convomem-quality/full-freeze.json';
function requireThat(v,m){if(!v)throw new Error(m);}
function sha(b){return createHash('sha256').update(b).digest('hex');}
function load(f){return JSON.parse(fs.readFileSync(f));}
function equal(a,b){return JSON.stringify(a)===JSON.stringify(b);}
function stable(v){if(Array.isArray(v))return '['+v.map(stable).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';return JSON.stringify(v);}
function writeOnce(f,b){requireThat(!fs.existsSync(f),'Preserve prior validation evidence: '+f);fs.writeFileSync(f,b,{flag:'wx'});}
requireThat(process.argv.length===9,'Usage: node validate.mjs SOURCE_ROOT INPUT_CACHE MODEL_ROOT PORTABLE_FREEZE REFERENCE_DIRECTORY REPLAY_DIRECTORY RUNTIME_PYTHON');
const [sourceRoot,cache,models,freezePath,referenceRoot,replay,runtimePython]=process.argv.slice(2).map(p=>path.resolve(p));
const parentBytes=fs.readFileSync(path.join(sourceRoot,parentRel));
requireThat(sha(parentBytes)===parentFreezeSha,'Original parent freeze changed');
const parent=JSON.parse(parentBytes),manifestBytes=fs.readFileSync(freezePath),manifest=JSON.parse(manifestBytes);
requireThat(manifest.variant==='separate-portable-replay'&&manifest.parentSourceCommit===parentCommit&&manifest.parentFreezeSha256===parentFreezeSha,'Wrong portable contract');
const executionBytes=fs.readFileSync(path.join(replay,'portable-execution.json')),execution=JSON.parse(executionBytes);
const completion=load(path.join(replay,'completion.json')),raw=fs.readFileSync(path.join(replay,'retrieval.jsonl'));
requireThat(execution.strictParentRuntimeExecution===false&&execution.parentSourceCommit===parentCommit&&execution.parentFreezeSha256===parentFreezeSha,'Replay impersonates or changes parent execution');
requireThat(execution.sourceBaseCommit===parent.sourceBaseCommit&&execution.portableFreezeSha256===sha(manifestBytes),'Replay base/manifest identity differs');
requireThat(equal(execution.selection,parent.selection)&&equal(execution.models,parent.models),'Scientific policy or models changed');
requireThat(equal(execution.wrapperHashes,manifest.wrapperHashes),'Wrapper identity changed');
requireThat(/^[0-9a-f]{40}$/.test(execution.portableSourceCommit),'Published portable source commit required');
for(const [name,expected]of Object.entries(manifest.wrapperHashes)){
 const f=path.join(here,name),rel=path.relative(wrapperRoot,f);
 requireThat(sha(fs.readFileSync(f))===expected,'Portable source changed: '+name);
 requireThat(sha(execFileSync('git',['-C',wrapperRoot,'show',execution.portableSourceCommit+':'+rel]))===expected,'Published portable source differs: '+name);
}
requireThat(sha(execFileSync('git',['-C',wrapperRoot,'show',execution.portableSourceCommit+':'+path.relative(wrapperRoot,freezePath)]))===sha(manifestBytes),'Published portable manifest changed');
for(const [rel,expected]of Object.entries({...parent.sourceHashes,...Object.fromEntries(Object.entries(parent.coreSourceHashes).map(([rel,v])=>['src/memory_book/'+rel,v]))})){
 requireThat(sha(fs.readFileSync(path.join(sourceRoot,rel)))===expected,'Parent scientific source changed: '+rel);
 requireThat(sha(execFileSync('git',['-C',sourceRoot,'show',parentCommit+':'+rel]))===expected,'Parent published source changed: '+rel);
}
for(const [rel,pin]of Object.entries(manifest.referenceFiles)){
 const b=fs.readFileSync(path.join(referenceRoot,rel));
 requireThat(b.length===pin.bytes&&sha(b)===pin.sha256,'Frozen original reference changed: '+rel);
}
for(const [name,pin]of Object.entries(parent.models.reranker.files)){
 const b=fs.readFileSync(path.join(models,'reranker',name));requireThat(b.length===pin.bytes&&sha(b)===pin.sha256,'Reranker changed: '+name);
}
requireThat(equal(load(path.join(models,'reranker/manifest.json')),parent.models.reranker),'Reranker manifest changed');
for(const pin of parent.models.embedding.files){const b=fs.readFileSync(path.join(models,'embedding',pin.path));requireThat(b.length===pin.bytes&&sha(b)===pin.sha256,'Embedding changed: '+pin.path);}
const sourceBytes=fs.readFileSync(path.join(cache,'source-only.json')),evaluationBytes=fs.readFileSync(path.join(cache,'evaluation-only.json'));
requireThat(sha(sourceBytes)===parent.inputs.sourceOnly.sha256&&execution.sourceOnlySha256===sha(sourceBytes),'Source-only identity changed');
requireThat(sha(evaluationBytes)===parent.inputs.evaluationOnly.sha256,'Original evaluator changed');
const sourceManifestBytes=fs.readFileSync(path.join(cache,'source-manifest.json'));
requireThat(sha(sourceManifestBytes)===parent.inputs.sourceManifestSha256,'Input source manifest changed');
for(const [rel,pin]of Object.entries(JSON.parse(sourceManifestBytes).officialFiles)){
 const b=fs.readFileSync(path.join(cache,'official',rel));requireThat(b.length===pin.bytes&&sha(b)===pin.sha256,'Original official scorer/data changed: '+rel);
}
requireThat(completion.executionId===execution.executionId&&completion.startedAt===execution.startedAt&&completion.portableExecutionSha256===sha(executionBytes),'Replay execution identity changed');
requireThat(completion.parentFreezeSha256===parentFreezeSha&&completion.portableFreezeSha256===sha(manifestBytes)&&completion.rawSha256===sha(raw),'Replay receipts changed');
requireThat(completion.inputQuestions===525&&completion.sourceMessages===24696&&execution.inputQuestions===525&&execution.sourceMessages===24696,'Replay population changed');
requireThat(Date.parse(completion.completedAt)>Date.parse(execution.startedAt)&&Number.isFinite(completion.durationMs)&&completion.durationMs>0,'Invalid actual execution timing');
for(const name of ['numpy','onnxruntime','tokenizers'])requireThat(execution.actualRuntime.numericVersions[name]===parent.runtime[name],'Frozen numerical package differs');
const settings=execution.onnxSessionSettings;
requireThat(equal(settings.reranker.providers,['CPUExecutionProvider'])&&equal(settings.embedding.providers,['CPUExecutionProvider'])&&
 settings.reranker.intraOpThreads===2&&settings.reranker.interOpThreads===1&&settings.embedding.intraOpThreads===1&&settings.embedding.interOpThreads===1,'Original CPU session/thread settings changed');
const runtimeValidation=JSON.parse(execFileSync(runtimePython,[path.join(here,'replay.py'),'--source-root',sourceRoot,'--audit-runtime',replay],{encoding:'utf8',maxBuffer:1024*1024}));
requireThat(runtimeValidation.portableExecutionSha256===sha(executionBytes),'Actual runtime rehash does not bind this execution');
const {aggregateMetrics}=await import(pathToFileURL(path.join(cache,'official/scripts/lib/bench-metrics.ts')));
const sources=JSON.parse(sourceBytes),evaluation=JSON.parse(evaluationBytes),receipts=raw.toString('utf8').trimEnd().split('\n').map(JSON.parse);
requireThat(sources.length===525&&evaluation.length===525&&receipts.length===525,'Full original population required');
let sourceMessages=0,indexLatencyMs=0,returnedSources=0;
const rows=receipts.map((r,index)=>{
 const source=sources[index],gold=evaluation[index],coordinates=[];
 source.sessions.forEach((s,si)=>s.forEach((_,ti)=>coordinates.push([si,ti])));
 const count=coordinates.length,cap=Math.min(10,Math.max(0,count-1));
 requireThat(equal(coordinates,gold.coordinates)&&count===gold.sourceIds.length&&new Set(gold.sourceIds).size===count,'Original coordinate/source-ID bijection changed');
 requireThat(r.index===index&&r.sourceMessages===count&&r.indexedMessages===count&&r.semanticSources===count&&r.sourceAudit===true&&r.effectiveCap===cap,'Complete original source audit or cap changed');
 requireThat(Array.isArray(r.coordinates)&&r.coordinates.length<=cap,'Output budget changed');
 const mapping=new Map(coordinates.map((p,i)=>[JSON.stringify(p),gold.sourceIds[i]]));
 const keys=r.coordinates.map(p=>{requireThat(Array.isArray(p)&&p.length===2&&p.every(Number.isInteger),'Invalid coordinate');return JSON.stringify(p);});
 requireThat(new Set(keys).size===keys.length&&keys.every(k=>mapping.has(k)),'Duplicate or out-of-scope coordinate');
 requireThat(Number.isFinite(r.latencyMs)&&r.latencyMs>0&&Number.isFinite(r.indexLatencyMs)&&r.indexLatencyMs>=0,'Invalid observed latency');
 sourceMessages+=count;indexLatencyMs+=r.indexLatencyMs;returnedSources+=keys.length;
 return{questionId:gold.questionId,category:gold.category,relevantIds:gold.relevantIds,retrievedIds:keys.map(k=>mapping.get(k)),latencyMs:r.latencyMs};
});
const result=aggregateMetrics(rows);
requireThat(result.perQuestion.length===525&&result.at10.questionCount===387&&rows.filter(r=>!r.relevantIds.length).length===138&&sourceMessages===24696,'Original denominator or message population changed');

function qualityView(report){return{metrics:{at5:report.at5,at10:report.at10},perCategory:report.perCategory,
 perQuestion:report.perQuestion.map(({latencyMs,...quality})=>quality)};}
const comparisons=[],referenceRankings=[];
requireThat(equal(manifest.referenceTrials,[1,2,3]),'All three original frozen trials required; no best-trial selection');
for(const trial of manifest.referenceTrials){
 const base=path.join(referenceRoot,`trial-${trial}`),ref=JSON.parse(gunzipSync(fs.readFileSync(path.join(base,'scored.json.gz'))));
 const refCompletion=load(path.join(base,'completion.json')),refAudit=load(path.join(base,'audit.json'));
 const refRaw=fs.readFileSync(path.join(base,'retrieval.jsonl'));
 requireThat(refCompletion.trial===trial&&refCompletion.inputQuestions===525&&refCompletion.sourceCommit===parentCommit&&refCompletion.freezeSha256===parentFreezeSha,'Wrong archived original trial identity');
 requireThat(refCompletion.rawSha256===sha(refRaw)&&refAudit.rawSha256===sha(refRaw)&&refAudit.freezeSha256===parentFreezeSha,'Archived raw reference binding changed');
 requireThat(equal(ref.provenance,refCompletion)&&ref.perQuestion.length===525&&ref.scoredQuestions===387&&ref.skippedNoEvidence===138&&ref.sourceMessages===24696,'Archived reference population/provenance changed');
 const refReceipts=refRaw.toString('utf8').trimEnd().split('\n').map(JSON.parse);
 requireThat(refReceipts.length===525,'Incomplete archived original raw trial');
 ref.perQuestion.forEach((r,i)=>{
  const gold=evaluation[i],rawRow=refReceipts[i],count=gold.sourceIds.length,cap=Math.min(10,Math.max(0,count-1));
  requireThat(r.questionId===gold.questionId&&r.category===gold.category&&equal(r.relevantIds,gold.relevantIds),'Archived original question/gold differs');
  const mapping=new Map(gold.coordinates.map((p,j)=>[JSON.stringify(p),gold.sourceIds[j]]));
  const keys=rawRow.coordinates.map(p=>JSON.stringify(p));
  requireThat(rawRow.index===i&&rawRow.sourceMessages===count&&rawRow.indexedMessages===count&&rawRow.semanticSources===count&&rawRow.sourceAudit===true&&rawRow.effectiveCap===cap,'Archived source audit changed');
  requireThat(keys.length<=cap&&new Set(keys).size===keys.length&&keys.every(k=>mapping.has(k)),'Archived coordinates changed');
  requireThat(equal(keys.map(k=>mapping.get(k)),r.retrievedIds),'Archived raw/source-ID map changed');
 });
 const recomputed=aggregateMetrics(ref.perQuestion);
 requireThat(equal(recomputed.at5,ref.metrics.at5)&&equal(recomputed.at10,ref.metrics.at10)&&equal(recomputed.perCategory,ref.perCategory),'Archived original scores differ from unchanged official scorer');
 const ranked=ref.perQuestion.map(r=>r.retrievedIds),changed=[];
 rows.forEach((r,i)=>{if(!equal(r.retrievedIds,ranked[i]))changed.push({index:i,questionId:r.questionId});});
 referenceRankings.push(ranked);
 comparisons.push({trial,originalExecutionId:refCompletion.executionId,orderedRankingsIdentical:changed.length===0,
  changedQuestionCount:changed.length,changedQuestions:changed,
  allOfficialQualityFieldsIdentical:stable(qualityView(result))===stable(qualityView(recomputed)),
  metricDeltaAt10:Object.fromEntries(Object.keys(result.at10).map(k=>[k,result.at10[k]-recomputed.at10[k]]))});
}
const allRankings=comparisons.every(r=>r.orderedRankingsIdentical),allQuality=comparisons.every(r=>r.allOfficialQualityFieldsIdentical);
const report={benchmark:'convomem-retrieval-only',provider:'AI-Memory-Book separately recorded portable replay',
 sampledQuestions:525,scoredQuestions:387,skippedNoEvidence:138,sourceMessages,topK:10,effectiveCapPolicy:'min(10,max(0,N-1))',
 metrics:{at5:result.at5,at10:result.at10},perCategory:result.perCategory,perQuestion:result.perQuestion,
 latency:result.latency,indexLatencyMs,returnedSources,provenance:completion,portableExecutionSha256:sha(executionBytes)};
const scored=gzipSync(Buffer.from(JSON.stringify(report)+'\n'),{level:9,mtime:0});
writeOnce(path.join(replay,'portable-scored.json.gz'),scored);
const audit={status:allRankings&&allQuality?'OBSERVED_PORTABLE_PARITY_ON_ALL_ORIGINAL_INPUTS':'VALID_PORTABLE_REPLAY_WITH_RETAINED_DIFFERENCES',
 scientificIntegrityPassed:true,countsTowardOriginalFrozenTrials:false,originalFrozenTrialCount:3,
 parentSourceCommit:parentCommit,parentFreezeSha256:parentFreezeSha,sourceBaseCommit:parent.sourceBaseCommit,
 portableSourceCommit:execution.portableSourceCommit,portableFreezeSha256:sha(manifestBytes),portableExecutionSha256:sha(executionBytes),
 runtimeFilesSha256:execution.runtimeFilesSha256,rawSha256:sha(raw),scoredSha256:sha(scored),
 inputQuestions:525,scoreableQuestions:387,emptyGoldQuestions:138,sourceMessages,
 actualRuntimeRehashed:true,runtimeValidation,runtimeDifferencesFromParent:execution.runtimeDifferencesFromParent,
 originalTrialsHaveIdenticalOrderedRankings:referenceRankings.every(r=>equal(r,referenceRankings[0])),
 orderedRankingParityAcrossAllThree:allRankings,officialQualityParityAcrossAllThree:allQuality,comparisons,
 metrics:report.metrics,perCategory:report.perCategory,latency:result.latency,indexLatencyMs,durationMs:completion.durationMs,
 modelLoadMs:execution.modelLoadMs,validatorRuntime:{node:process.version,platform:process.platform,architecture:process.arch},
 caveats:['All 525 inputs were previously exposed public examples; this is historical replay.',
  'Matching complete ranks and scores on these inputs does not establish logit identity or behavior on new inputs.',
  'Runtime/latency/provenance differences are recorded separately; no controlled speed or original-runtime equivalence claim.']};
writeOnce(path.join(replay,'portable-audit.json'),JSON.stringify(audit,null,2)+'\n');
console.log(JSON.stringify({status:audit.status,scientificIntegrityPassed:true,orderedRankingParityAcrossAllThree:allRankings,
 officialQualityParityAcrossAllThree:allQuality,metrics:report.metrics.at10,runtimeDifferencesFromParent:audit.runtimeDifferencesFromParent},null,2));
