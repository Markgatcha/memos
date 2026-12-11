// Run from a MemOS checkout; only raw speaker/text and queries reach retrieval.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {cpus,arch,platform} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {strict as assert} from 'node:assert';
const here=fileURLToPath(new URL('.',import.meta.url));
const dataset='scripts/dataset/locomo/data/locomo10.json';
const metrics='scripts/lib/bench-metrics.ts';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const sha=file=>digest(readFileSync(file));
const out=process.argv[2];
const trials=Number(process.argv[3]??1);
if(!out||!Number.isInteger(trials)||trials<1)throw Error('Pass fresh output directory and trial count');
const files={
 [dataset]:'79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4',
 [metrics]:'b057679e1e1b1376605f3ee3dd01b4881f134869fc70c4534469680546581dd8',
};
for(const [file,hash]of Object.entries(files))assert.equal(sha(file),hash);
const {aggregateMetrics,dedupeRankedIds}=await import(pathToFileURL(resolve(metrics)));
const data=JSON.parse(readFileSync(dataset,'utf8'));
const categories=['','multi_hop','temporal','open_domain','single_hop','adversarial'];
const sessions=data.map(d=>Object.entries(d.conversation).filter(([key,chats])=>
 key!=='speaker_a'&&key!=='speaker_b'&&!key.endsWith('_date_time')&&Array.isArray(chats))
 .map(([,chats])=>chats.filter(c=>c?.dia_id)));
const payload=data.map((d,i)=>({sessions:sessions[i].map(ss=>ss.map(r=>[r.speaker,r.text])),queries:d.qa.map(q=>q.question)}));
assert.equal(data.length,10);assert.equal(sessions.flat().length,272);
assert.equal(sessions.flat(2).length,5882);assert.equal(data.flatMap(c=>c.qa).length,1986);
mkdirSync(out);
const summary={system:'AI-Memory-Book',core:'856775d4e0d7fde81fb7ccc922b9922dff2cdd7f',
 memos:'aa01c7e9efddf81a2b0ab75747315ca7431a7ebc',k:10,submittedQuestions:1986,
 sha256:{...files,...Object.fromEntries(['neural_replay.mjs','neural_search.py','neural_dialogue.py','baseline.py','rerank.py','models/manifest.json','models/rerank.onnx','models/tokenizer.json'].map(n=>[n,sha(join(here,n))]))},
 hardware:{platform:platform(),arch:arch(),cpu:cpus()[0]?.model,node:process.version},
 baseline:[],neural:[]};
let baselineRows;
for(const variant of ['baseline','neural'])for(let trial=1;trial<=trials;trial++){
 const run=spawnSync(process.env.PYTHON??'python3',[join(here,'neural_search.py'),variant],{
  input:JSON.stringify(payload),encoding:'utf8',maxBuffer:20_000_000,stdio:['pipe','pipe','inherit'],
  env:{...process.env,MEMORY_BOOK_TEXT_BACKEND:'native',PYTHONDONTWRITEBYTECODE:'1'},
 });
 if(run.status!==0)throw Error(run.stderr||run.error||'Retrieval failed');
 const {results,seconds,sqlite,python,memory_book}=JSON.parse(run.stdout);
 assert.equal(memory_book,'0.13.0');summary.runtime={python,sqlite,memory_book};
 assert.equal(results.length,data.length);
 const rows=data.flatMap((d,i)=>{
  assert.equal(results[i].rows.length,d.qa.length);
  return d.qa.map((q,j)=>{
   const [positions,latencyMs]=results[i].rows[j];assert.ok(positions.length<=10);
   const ids=positions.map(([s,p])=>{assert.ok(Number.isInteger(s)&&Number.isInteger(p));return sessions[i][s][p].dia_id;});
   assert.equal(ids.length,dedupeRankedIds(ids).length);
   return {questionId:`conv${i}_q${j}`,relevantIds:(q.evidence??[]).filter(e=>typeof e==='string'&&e.length>0),
    retrievedIds:ids,category:categories[q.category]??`cat_${q.category}`,latencyMs};
  });
 });
 const {perQuestion,...scores}=aggregateMetrics(rows);assert.equal(scores.at10.questionCount,1982);
 const orderedRanksSha256=digest(JSON.stringify(perQuestion.map(q=>[q.questionId,q.retrievedIds])));
 if(trial>1)assert.equal(orderedRanksSha256,summary[variant][0].orderedRanksSha256);
 const report={...scores,development01:aggregateMetrics(rows.filter(r=>/^conv[01]_/.test(r.questionId))),
  remaining29:aggregateMetrics(rows.filter(r=>/^conv[2-9]_/.test(r.questionId))),orderedRanksSha256,
  seconds,indexSeconds:results.reduce((s,r)=>s+r.index_seconds,0),
  shortLists:rows.filter(r=>r.retrievedIds.length<10).length,emptyLists:rows.filter(r=>!r.retrievedIds.length).length};
 delete report.development01.perQuestion;delete report.remaining29.perQuestion;
 const name=`${variant}-questions-${trial}.jsonl`;
 writeFileSync(join(out,name),perQuestion.map(q=>JSON.stringify(q)+'\n').join(''));
 report.questionsSha256=sha(join(out,name));
 if(variant==='baseline')baselineRows=perQuestion;
 else{
  let improved=0,lost=0,allImproved=0,allLost=0;
  for(const[i,r]of perQuestion.entries()){
   if(!r.relevantIds.length)continue;
   const before=baselineRows[i];
   if(!before.relevantRetrievedAt10&&r.relevantRetrievedAt10)improved++;
   if(before.relevantRetrievedAt10&&!r.relevantRetrievedAt10)lost++;
   const count=new Set(r.relevantIds).size;
   if(before.relevantRetrievedAt10<count&&r.relevantRetrievedAt10===count)allImproved++;
   if(before.relevantRetrievedAt10===count&&r.relevantRetrievedAt10<count)allLost++;
  }
  report.pairedHit={improved,lost,tied:scores.at10.questionCount-improved-lost};
  report.pairedAllEvidence={improved:allImproved,lost:allLost,tied:scores.at10.questionCount-allImproved-allLost};
 }
 summary[variant].push(report);
 console.log(JSON.stringify({variant,trial,at10:report.at10,multi_hop:report.perCategory.multi_hop,orderedRanksSha256,seconds}));
 writeFileSync(join(out,'measurement.json'),JSON.stringify(summary,null,2)+'\n');
}
