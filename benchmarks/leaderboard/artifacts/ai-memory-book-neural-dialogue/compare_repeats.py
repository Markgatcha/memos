"""Audit explicit completed repeats and report all observed score dispersion."""
import argparse
import hashlib
import json
import math
import pathlib
import statistics
import tempfile
import os

def require(condition,message):
    if not condition:raise ValueError(message)

def summary(values):
    require(len(values)>=3,'At least three observations are required')
    require(all(isinstance(x,(int,float)) and not isinstance(x,bool) and math.isfinite(x) for x in values),'Non-finite or missing metric')
    return {'values':values,'mean':statistics.mean(values),'sampleStdDev':statistics.stdev(values),'min':min(values),'max':max(values)}

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('outputs',nargs='+',type=pathlib.Path)
parser.add_argument('--variant',choices=['context','neural'],required=True)
parser.add_argument('--expected-runs',type=int,default=3)
parser.add_argument('--output',type=pathlib.Path,required=True)
a=parser.parse_args()
require(a.expected_runs>=3,'Expected runs must be at least three')
paths=[p.resolve() for p in a.outputs];destination=a.output.resolve()
require(len(set(paths))==len(paths),'Duplicate run directories were supplied')
require(not a.output.exists() and not a.output.is_symlink(),'Aggregate output must be fresh')
require(not any(destination==p or destination.is_relative_to(p) for p in paths),'Aggregate output must be outside the immutable run directories')
trials=[];fingerprints=[];controls=[]
for directory in paths:
    m=json.loads((directory/'measurement.json').read_text())
    require(m.get('submittedQuestions')==1986,'Not all 1986 questions were submitted')
    selected=m.get(a.variant,[]);baseline=m.get('baseline',[])
    require(len(selected)>0 and len(selected)==len(baseline),'Incomplete route/control trials')
    fingerprints.append(m['sha256'])
    for number,(t,b) in enumerate(zip(selected,baseline),1):
        require(t['at10']['questionCount']==1982 and b['at10']['questionCount']==1982,'Unexpected recall denominator')
        record=directory/f'{a.variant}-questions-{number}.jsonl'
        raw=record.read_bytes()
        require(len(raw.splitlines())==1986,'Incomplete per-question records')
        require(hashlib.sha256(raw).hexdigest()==t['questionsSha256'],'Per-question hash mismatch')
        trials.append({'directory':str(directory),'orderedRanksSha256':t['orderedRanksSha256'],'questionsSha256':t['questionsSha256'],
            'at10':t['at10'],'perCategory':t['perCategory'],'seconds':t['seconds'],'indexSeconds':t['indexSeconds'],
            'latency':t['latency'],'runtime':m['runtime'],'hardware':m['hardware']})
        controls.append({'orderedRanksSha256':b['orderedRanksSha256'],'at10':b['at10'],'perCategory':b['perCategory']})
require(len(trials)==a.expected_runs,f'Expected {a.expected_runs} complete runs, received {len(trials)}')
require(len({t['questionsSha256'] for t in trials})==len(trials),'Duplicate records do not establish distinct repeats')
require(all(x==fingerprints[0] for x in fingerprints),'Source or input hashes differ')
require(all(c==controls[0] for c in controls),'Baseline controls differ')
same_ranks=all(t['orderedRanksSha256']==trials[0]['orderedRanksSha256'] for t in trials)
same_metrics=all(t['at10']==trials[0]['at10'] and t['perCategory']==trials[0]['perCategory'] for t in trials)
metric_summary={key:summary([t['at10'][key] for t in trials]) for key in trials[0]['at10']}
category_summary={category:{key:summary([t['perCategory'][category][key] for t in trials]) for key in metrics}
                  for category,metrics in trials[0]['perCategory'].items()}
report={'variant':a.variant,'freshTrials':len(trials),'expectedRuns':a.expected_runs,
        'identicalOrderedRankings':same_ranks,'identicalMetrics':same_metrics,
        'orderedRanksSha256':trials[0]['orderedRanksSha256'] if same_ranks else None,
        'orderedRankHashes':sorted({t['orderedRanksSha256'] for t in trials}),
        'at10':{key:value['mean'] for key,value in metric_summary.items()},'metricsAcrossTrials':metric_summary,
        'perCategory':{category:{key:value['mean'] for key,value in metrics.items()} for category,metrics in category_summary.items()},
        'categoryMetricsAcrossTrials':category_summary,'baselineControl':controls[0],
        'wallSecondsMean':statistics.mean(t['seconds'] for t in trials),'wallSecondsMin':min(t['seconds'] for t in trials),
        'wallSecondsMax':max(t['seconds'] for t in trials),'trials':trials,'sha256':fingerprints[0]}
destination.parent.mkdir(parents=True,exist_ok=True)
with tempfile.NamedTemporaryFile(mode='w',dir=destination.parent,prefix=destination.name+'.',suffix='.tmp',delete=False) as f:
    temporary=pathlib.Path(f.name);json.dump(report,f,indent=2);f.write('\n')
try:
    # Exclusive publication preserves the fresh-output rule even under a race.
    os.link(temporary,destination)
finally:temporary.unlink(missing_ok=True)
print(json.dumps({k:report[k] for k in ['variant','freshTrials','identicalOrderedRankings','orderedRankHashes','at10']},indent=2))
