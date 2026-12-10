"""Development-only quality/cost ablation with fixed cached local logits."""
import json,math,pathlib
p=pathlib.Path(__file__).parent
features=json.loads((p/'neural-dev-features.json').read_text());trials=[]
for count in (20,30,40,60):
 for ctx in (.5,.75,1):
  for weight in (4,8,12):
   results=[]
   for c in features:
    rows=[]
    for f in c:
     nn=min(count,len(f['positions']))
     scores=[(1-ctx)*f['own'][j]+ctx*f['context'][j]+weight*math.log(max(1e-9,f['lexical'][j]/f['lexical'][0])) for j in range(nn)]
     order=sorted(range(nn),key=lambda j:(-scores[j],f['positions'][j]))[:10]
     rows.append([f['positions'][j] for j in order])
    results.append(rows)
   trials.append({'name':f'budget_n{count}_ctx{ctx}_lex{weight}', 'params':{'candidates':count,'context_mix':ctx,'lexical_weight':weight,'base_near2':2.5,'base_ask_forward':1.5},'results':results})
(p/'neural-budget-ranks.json').write_text(json.dumps(trials,separators=(',',':')))
