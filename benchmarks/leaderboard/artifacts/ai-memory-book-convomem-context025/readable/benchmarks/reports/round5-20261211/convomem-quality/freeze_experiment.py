"""Bind the predeclared ConvoMem development design before real feature queries."""
from __future__ import annotations
from datetime import datetime,timezone
import hashlib
import importlib.metadata
import json
from pathlib import Path
import platform
import sys

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[3]
sys.path.insert(0,str(ROOT))
import memory_book
from memory_book._text_backend import NATIVE

def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def require(value,reason):
    if not value:raise ValueError(reason)

def main():
    target=HERE/"development-freeze.json"
    require(not target.exists(),"Existing development freeze cannot be rewritten")
    old=json.loads((ROOT/"benchmarks/reports/round4-20261211/convomem/hybrid-transfer/freeze.json").read_bytes())
    plan=json.loads((HERE/"plan.json").read_bytes())
    split=json.loads((HERE/"split.json").read_bytes())
    source=Path("/workspace/scratch/16a01906cc3e/r5-convomem-inputs/source-only.json")
    require(sha(source)==old["inputs"]["sourceOnly"]["sha256"]==split["sourceOnlySha256"],"Source-only identity mismatch")
    queries=json.loads(source.read_bytes())
    require(len(split["developmentIndices"])==105 and len(set(split["developmentIndices"]))==105,"Invalid dev population")
    source_hashes=dict(old["sourceHashes"])
    for name in ("plan.json","split.json","collect_features.py","select_rankings.py","score_development.mjs","freeze_experiment.py"):
        p=HERE/name
        source_hashes[str(p.relative_to(ROOT))]=sha(p)
    for name,expected in source_hashes.items():require(sha(ROOT/name)==expected,"Frozen source differs: "+name)
    core=Path(memory_book.__file__).resolve().parent
    for name,expected in old["coreSourceHashes"].items():require(sha(core/name)==expected,"Actual core differs: "+name)
    require(NATIVE is not None,"Native core required")
    runtime={**old["runtime"],"python":sys.version,"platform":platform.platform(),
             "nativeBinarySha256":sha(Path(NATIVE.__file__)),
             **{name:importlib.metadata.version(name)for name in ("numpy","onnxruntime","tokenizers")}}
    for name in ("numpy","onnxruntime","tokenizers"):require(runtime[name]==old["runtime"][name],"Frozen numerical runtime version changed")
    references=dict(old["referenceFiles"])
    for rel in ("benchmarks/reports/round4-20261211/convomem/hybrid-transfer/summary.json",
                "benchmarks/reports/round4-20261211/convomem/hybrid-transfer/trial-1/scored.json.gz"):
        references[rel]=sha(ROOT/rel)
    freeze={"createdAt":datetime.now(timezone.utc).isoformat(),"variant":"convomem-quality-development",
       "sourceBaseCommit":plan["sourceBaseCommit"],"coreCommit":old["coreCommit"],"upstreamCommit":old["upstreamCommit"],
       "models":old["models"],"selection":plan["candidates"][0]["selection"],"candidates":plan["candidates"],
       "inputs":old["inputs"],"coreSourceHashes":old["coreSourceHashes"],"sourceHashes":source_hashes,
       "referenceFiles":references,"runtime":runtime,"developmentIndices":split["developmentIndices"],
       "historicalCheckIndices":split["historicalCheckIndices"],
       "developmentSourceMessages":sum(sum(len(s)for s in queries[i]["sessions"])for i in split["developmentIndices"]),
       "protocol":plan,"splitSha256":sha(HERE/"split.json"),"planSha256":sha(HERE/"plan.json"),
       "priorBinaryIdentity":old["runtime"]["nativeBinarySha256"],
       "runtimeBinding":"New round5 execution uses current compiled binary; original freezes and receipts are unchanged."}
    target.write_text(json.dumps(freeze,indent=2)+"\n")
    print(json.dumps({"freezeSha256":sha(target),"sourcePins":len(source_hashes),"corePins":len(old["coreSourceHashes"]),
                     "devQuestions":105,"devSourceMessages":freeze["developmentSourceMessages"],
                     "nativeBinarySha256":runtime["nativeBinarySha256"]}))

if __name__=="__main__":main()
