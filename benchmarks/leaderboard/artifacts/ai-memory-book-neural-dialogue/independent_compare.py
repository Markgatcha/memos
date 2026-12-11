"""Independent integrity/paired analysis after the frozen official-score run."""
import hashlib
import json
import math
import pathlib
import sys
from collections import Counter

root=pathlib.Path(__file__).resolve().parent
out=pathlib.Path(sys.argv[1])
measurement=json.loads((out/'measurement.json').read_text())
data=json.loads((root.parent/'memos-exp/vendor/scripts/dataset/locomo/data/locomo10.json').read_text())
categories=['','multi_hop','temporal','open_domain','single_hop','adversarial']
expected={}
valid={}
for ci,c in enumerate(data):
    valid[ci]={r['dia_id'] for k,ss in c['conversation'].items() if isinstance(ss,list) and not k.endswith('_date_time') for r in ss if r.get('dia_id')}
    for qi,q in enumerate(c['qa']):
        expected[f'conv{ci}_q{qi}']=(ci,[e for e in q.get('evidence',[]) if isinstance(e,str) and e],categories[q['category']])

def read(variant,trial):
    rows=[json.loads(x) for x in (out/f'{variant}-questions-{trial}.jsonl').read_text().splitlines()]
    assert len(rows)==1986
    assert len({r['questionId'] for r in rows})==1986
    for row in rows:
        ci,gold,cat=expected[row['questionId']]
        assert row['relevantIds']==gold and row['category']==cat
        ids=row['retrievedIds']
        assert len(ids)==len(set(ids))<=10
        assert set(ids)<=valid[ci]
    return rows

def scores(rows,k=10):
    rows=[r for r in rows if r['relevantIds']]
    sums=Counter()
    for row in rows:
        relevant=set(row['relevantIds']);ids=row['retrievedIds'][:k]
        found=sum(x in relevant for x in ids)
        sums['hitRate']+=bool(found)
        sums['evidenceRecall']+=found/len(relevant)
        sums['allEvidenceRecall']+=found==len(relevant)
        sums['precision']+=found/len(ids) if ids else 0
        sums['mrr']+=next((1/(i+1) for i,x in enumerate(ids) if x in relevant),0)
        dcg=sum(1/math.log2(i+2) for i,x in enumerate(ids) if x in relevant)
        ideal=sum(1/math.log2(i+2) for i in range(min(len(relevant),k)))
        sums['ndcg']+=dcg/ideal if ideal else 0
        sums['found']+=found;sums['gold']+=len(row['relevantIds']);sums['depth']+=len(ids)
    n=len(rows)
    return {key:sums[key]/n for key in ('hitRate','evidenceRecall','allEvidenceRecall','precision','mrr','ndcg')}|{
        'evidenceRecallMicro':sums['found']/sums['gold'],'precisionMicro':sums['found']/sums['depth'],'questionCount':n}

def paired(before,after):
    hit=Counter();all_evidence=Counter();deltas=[]
    for a,b in zip(before,after):
        assert a['questionId']==b['questionId']
        if not a['relevantIds']:continue
        gold=set(a['relevantIds']);x=len(gold&set(a['retrievedIds']));y=len(gold&set(b['retrievedIds']))
        hit['improved' if y>0 and x==0 else 'lost' if x>0 and y==0 else 'tied']+=1
        all_evidence['improved' if y==len(gold) and x<len(gold) else 'lost' if x==len(gold) and y<len(gold) else 'tied']+=1
        deltas.append((y-x)/len(gold))
    def exact_p(c):
        n=c['improved']+c['lost'];m=min(c['improved'],c['lost'])
        return min(1,2*sum(math.comb(n,k) for k in range(m+1))/(1<<n)) if n else 1
    return {'hit':dict(hit),'allEvidence':dict(all_evidence),
            'hitExactTwoSidedP':exact_p(hit),'allEvidenceExactTwoSidedP':exact_p(all_evidence),
            'meanEvidenceRecallDifference':sum(deltas)/len(deltas)}

report={'submittedQuestions':len(expected),'metricsSource':'Unmodified scripts/lib/bench-metrics.ts',
        'metricsSha256':hashlib.sha256((root.parent/'memos-exp/vendor/scripts/lib/bench-metrics.ts').read_bytes()).hexdigest(),
        'checks':[],'comparison':{}}
allrows={}
for variant in ('baseline','context'):
    for t,m in enumerate(measurement[variant],1):
        rows=read(variant,t);allrows[variant]=rows
        independently=scores(rows)
        for key,value in independently.items():assert abs(value-m['at10'][key])<1e-12,(variant,t,key)
        report['checks'].append({'variant':variant,'trial':t,'at10':independently,'all1986InputsAndSourceSlotsVerified':True})
for name,allowed in [('all',set(range(10))),('development01',{0,1}),('heldout29',set(range(2,10)))]:
    aa=[r for r in allrows['baseline'] if expected[r['questionId']][0] in allowed]
    bb=[r for r in allrows['context'] if expected[r['questionId']][0] in allowed]
    report['comparison'][name]={'baseline':scores(aa),'context':scores(bb),'paired':paired(aa,bb)}
(out/'independent-comparison.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report['comparison'],indent=2))
