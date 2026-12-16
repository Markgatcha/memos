import json, pathlib, sys, time
from candidate import Dialogue
root=pathlib.Path(__file__).parent
configs=json.loads((root/sys.argv[1]).read_text())
engines=[];questions=[]
for c in json.loads((root/'development01.json').read_text()):
 e=Dialogue()
 for k,s in c['conversation'].items():
  if not isinstance(s,list) or k.endswith('_date_time'):continue
  e.add([(r['speaker'],r['text']) for r in s if r.get('dia_id')])
 e.flush()
 questions.append([q['question'] for q in c['qa']])
 for q in questions[-1]: e.prepare(q)
 engines.append(e)
result=[]
for cfg in configs:
 rows=[]
 start=time.perf_counter()
 for e,qq in zip(engines,questions):
  from candidate import DEFAULTS
  e.params=DEFAULTS | cfg['params']
  rows.append([e.search(q,10) for q in qq])
 result.append(dict(**cfg,results=rows))
 print(cfg['name'],round(time.perf_counter()-start,3),flush=True)
(root/sys.argv[2]).write_text(json.dumps(result,separators=(',',':')))
for e in engines:e.close()
