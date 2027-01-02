import { readFileSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { aggregateMetrics } from '../memos-exp/vendor/scripts/lib/bench-metrics.ts';
const dev = JSON.parse(readFileSync(new URL('./development01.json', import.meta.url), 'utf8'));
const cats=['','multi_hop','temporal','open_domain','single_hop','adversarial'];
const sessions=dev.map(c=>Object.entries(c.conversation).filter(([k,v])=>Array.isArray(v)&&!k.endsWith('_date_time')).map(([,v])=>v.filter(x=>x?.dia_id)));
const batches=JSON.parse(readFileSync(process.argv[2], 'utf8'));
for (const trial of batches) {
 const rows=dev.flatMap((c,i)=>c.qa.map((q,j)=>({questionId:`conv${i}_q${j}`, category:cats[q.category]??`cat_${q.category}`, relevantIds:(q.evidence??[]).filter(e=>typeof e==='string'&&e.length>0), retrievedIds:trial.results[i][j].map(([s,p])=>sessions[i][s][p].dia_id)})));
 const {perQuestion,...metrics}=aggregateMetrics(rows);
 const result={name:trial.name, params:trial.params, ...metrics, perConversation:dev.map((_,i)=>aggregateMetrics(rows.filter(r=>r.questionId.startsWith(`conv${i}_`))).at10), rankingsSha256:createHash('sha256').update(JSON.stringify(rows.map(r=>[r.questionId,r.retrievedIds]))).digest('hex')};
 appendFileSync(new URL('./iteration-scores.jsonl',import.meta.url), JSON.stringify(result)+'\n');
 console.log(JSON.stringify({name:result.name, hit:result.at10.hitRate,recall:result.at10.evidenceRecall,all:result.at10.allEvidenceRecall,multi:result.perCategory.multi_hop?.allEvidenceRecallAt10,mrr:result.at10.mrr}));
}
