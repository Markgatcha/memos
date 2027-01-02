"""Freeze portable code and all three completed parent reference trials; no inference."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
from replay import PARENT_COMMIT, PARENT_FREEZE_SHA256, PARENT_FREEZE_REL, require, sha
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[4]

def verify_independent_binding(independent, parent, references):
    require(independent["passed"] is True and independent["status"] == "PASS_FULL_THREE_TRIAL_AUDIT" and independent["completedTrials"] == 3,
            "Wait for the final independent three-trial audit")
    require(independent["sourceCommit"] == PARENT_COMMIT and independent["fullFreezeSha256"] == PARENT_FREEZE_SHA256,
            "Independent audit belongs to a different parent source/freeze")
    require(independent["selectedCandidate"] == parent["developmentDecision"]["name"], "Independent audit selected a different policy")
    require(independent["independentAggregate"]["summarySha256"] == sha(references / "summary.json"),
            "Independent audit does not bind the supplied aggregate summary")
    trials = independent["trials"]
    require([trial["trial"] for trial in trials] == [1, 2, 3], "Independent audit must bind exactly these three original trials")
    fields = {"started.json": "startedSha256", "completion.json": "completionSha256", "retrieval.jsonl": "rawSha256",
              "audit.json": "originalAuditSha256", "scored.json.gz": "scoredSha256"}
    for trial in trials:
        require(trial["sourceCommit"] == PARENT_COMMIT and trial["freezeSha256"] == PARENT_FREEZE_SHA256,
                "Independently audited trial has a different scientific identity")
        for name, field in fields.items():
            require(sha(references / f"trial-{trial['trial']}" / name) == trial[field],
                    "Independent audit does not bind the supplied trial artifact: " + name)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--references',type=Path,required=True)
    parser.add_argument('--independent-audit',type=Path,required=True)
    args=parser.parse_args()
    out=HERE/'portable-freeze.json'
    require(not out.exists(),'Portable manifest is write-once')
    parent_path=ROOT/PARENT_FREEZE_REL
    require(sha(parent_path)==PARENT_FREEZE_SHA256,'Original parent full freeze changed')
    parent=json.loads(parent_path.read_bytes())
    independent=json.loads(args.independent_audit.read_bytes())
    verify_independent_binding(independent, parent, args.references)
    summary=json.loads((args.references/'summary.json').read_bytes())
    require(summary['completedTrials']==3 and summary['trial1GatePassed'] is True and summary['sourceCommit']==PARENT_COMMIT and summary['freezeSha256']==PARENT_FREEZE_SHA256,'Complete gated original three-trial summary required')
    refs={}
    for trial in (1,2,3):
        completion=json.loads((args.references/f'trial-{trial}/completion.json').read_bytes())
        require(completion['trial']==trial and completion['inputQuestions']==525 and completion['sourceCommit']==PARENT_COMMIT and completion['freezeSha256']==PARENT_FREEZE_SHA256,'Wrong original reference trial')
        for name in ('started.json','completion.json','retrieval.jsonl','audit.json','scored.json.gz'):
            rel=f'trial-{trial}/{name}'
            path=args.references/rel
            refs[rel]={'sha256':sha(path),'bytes':path.stat().st_size}
    refs['summary.json']={'sha256':sha(args.references/'summary.json'),'bytes':(args.references/'summary.json').stat().st_size}
    names=('replay.py','validate.mjs','prepare_freeze.py','test_guards.py','README.md')
    wrapper_hashes={name:sha(HERE/name) for name in names}
    manifest={'createdAt':datetime.now(timezone.utc).isoformat(),'variant':'separate-portable-replay',
        'parentSourceCommit':PARENT_COMMIT,'sourceBaseCommit':parent['sourceBaseCommit'],
        'parentFreezeSha256':PARENT_FREEZE_SHA256,'wrapperHashes':wrapper_hashes,
        'selection':parent['selection'],'fixedNumericVersions':{name:parent['runtime'][name]for name in ('numpy','onnxruntime','tokenizers')},
        'fixedBenchmarkTokenizer':'0.12.0','referenceTrials':[1,2,3],'referenceFiles':refs,
        'parentIndependentAuditSha256':sha(args.independent_audit),'parentIndependentAuditStatus':independent['status'],
        'parentReferenceOrderedRankingsIdentical':summary['allTrialRankingsIdentical'],
        'contract':{'strictParentRuntimeExecution':False,'countsTowardOriginalFrozenTrials':False,
          'parentFreezeIsReadOnly':True,'newRuntimeReceipt':'portable-execution.json',
          'runtimeAudit':'Rehash actual installed core/native/Python/package files on the replay runtime during offline validation; no model inference in that audit',
          'fixedPipeline':'unchanged parent transfer.query_once, CrossEncoder, SemanticModel, HybridSelection and original official metric',
          'comparison':'Compare every original ordered source-ID list and all official quality fields with each of the three full references; retain all differences',
          'requiredPopulation':{'inputs':525,'scoreable':387,'emptyGold':138,'sourceMessages':24696},
          'cap':'min(10,max(0,N-1))','scope':'Historical public replay on a separately recorded runtime; no unseen-test, identical-logit or controlled-speed claim'}}
    out.write_text(json.dumps(manifest,indent=2)+'\n')
    print(json.dumps({'portableFreezeSha256':sha(out),'wrapperFiles':len(names),'parentReferenceFiles':len(refs),'parentIndependentAuditSha256':manifest['parentIndependentAuditSha256']}))

if __name__=='__main__':main()
