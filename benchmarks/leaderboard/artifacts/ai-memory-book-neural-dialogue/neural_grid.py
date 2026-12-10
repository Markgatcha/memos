"""Fuse cached development-only local-model logits with lexical scores."""
import json, math, pathlib
root=pathlib.Path(__file__).parent
features=json.loads((root/'neural-dev-features.json').read_text())
assert len(features)==2
trials=[]
for context_mix in (0,.25,.5,.75,1):
    for lexical_weight in (0,.25,.5,1,2,4,8):
        results=[]
        for conversation in features:
            rows=[]
            for f in conversation:
                logits=[(1-context_mix)*a+context_mix*b for a,b in zip(f['own'],f['context'])]
                scores=[n+lexical_weight*math.log(max(1e-9,l/f['lexical'][0])) for n,l in zip(logits,f['lexical'])]
                ranked=sorted(range(len(scores)),key=lambda i:(-scores[i],f['positions'][i]))[:10]
                rows.append([f['positions'][i] for i in ranked])
            results.append(rows)
        trials.append({'name':f'neural_ctx{context_mix}_lex{lexical_weight}', 'params':{'context_mix':context_mix,'lexical_weight':lexical_weight,'candidates':80,'base_near2':2.5,'base_ask_forward':1.5},'results':results})
(root/'neural-grid-ranks.json').write_text(json.dumps(trials,separators=(',',':')))
