"""Bind one development-selected candidate before any full historical run."""
from datetime import datetime, timezone
import gzip
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]

def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def require(value, reason):
    if not value: raise ValueError(reason)

def main():
    target = HERE / "full-freeze.json"
    closure_target = HERE / "publication-closure.json"
    require(not target.exists() and not closure_target.exists(), "Existing full freeze/closure cannot be rewritten")
    dev = json.loads((HERE / "development-freeze.json").read_bytes())
    summary = json.loads((HERE / "development-scored/summary.json").read_bytes())
    audit_path = HERE.parent / "convomem-quality-independent-audit.json"
    audit = json.loads(audit_path.read_bytes())
    require(audit["passed"] is True and audit["status"] == "PASS_DEVELOPMENT_AUDIT", "Independent development audit must pass")
    chosen = summary["selected"]
    require(chosen is not None and chosen["gatePassed"] is True and audit["selectedCandidate"] == chosen["name"], "Selection or independent gate differs")
    require(audit["developmentSelectionGatePassed"] is True and summary["fullEvaluationStarted"] is False, "Wrong experiment stage")
    require(summary["freezeSha256"] == sha(HERE / "development-freeze.json"), "Development decision freeze differs")
    source_hashes = dict(dev["sourceHashes"])
    for name in ("full_worker.py", "full_audit_and_score.mjs", "freeze_full.py", "test_full_contract.py", "README.md"):
        path = HERE / name
        source_hashes[str(path.relative_to(ROOT))] = sha(path)
    for rel, expected in source_hashes.items(): require(sha(ROOT / rel) == expected, "Source changed: " + rel)
    references = dict(dev["referenceFiles"])
    artifacts = ["development-freeze.json", "development-rankings.json", "development/started.json", "development/completion.json", "development/features.jsonl.gz", "development-scored/summary.json", "full-contract-checks.log"]
    artifacts += ["development-scored/" + row["name"] + ".json.gz" for row in dev["candidates"]]
    for rel in artifacts:
        path = HERE / rel
        references[str(path.relative_to(ROOT))] = sha(path)
    references[str(audit_path.relative_to(ROOT))] = sha(audit_path)
    prior_dir = ROOT / "benchmarks/reports/round4-20261211/convomem/hybrid-transfer"
    prior_freeze = json.loads((prior_dir / "freeze.json").read_bytes())
    prior_score = json.loads(gzip.decompress((prior_dir / "trial-1/scored.json.gz").read_bytes()))
    freeze = {"createdAt": datetime.now(timezone.utc).isoformat(), "variant": "convomem-quality-full-regression",
      "sourceBaseCommit": dev["sourceBaseCommit"], "coreCommit": dev["coreCommit"], "upstreamCommit": dev["upstreamCommit"],
      "selection": chosen["selection"], "models": dev["models"], "inputs": dev["inputs"],
      "coreSourceHashes": dev["coreSourceHashes"], "sourceHashes": source_hashes, "referenceFiles": references,
      "runtime": dev["runtime"], "developmentFreezeSha256": sha(HERE / "development-freeze.json"),
      "developmentIndependentAuditSha256": sha(audit_path),
      "developmentDecision": {key: chosen[key] for key in ("name", "selection", "at10", "gatePassed", "pairedAgainstControl")},
      "protocol": {**dev["protocol"], "nativeKnownAt10": prior_freeze["protocol"]["nativeKnownAt10"],
        "hybridKnownAt10": {key: prior_score["metrics"]["at10"][key] for key in ("hitRate", "evidenceRecall", "allEvidenceRecall")},
        "fullGateTolerance": 1e-12, "fullInputQuestions": 525, "fullSourceMessages": 24696,
        "fullScoreableQuestions": 387, "fullEmptyGoldQuestions": 138,
        "fullInference": "fresh process and fresh per-question store; all sources; no dev feature reuse",
        "fullContinuation": "one complete run; stop unless all three prior-hybrid recalls non-regress and at least one strictly improves; then exactly two fixed fresh runs",
        "sourceCommitPolicy": "required CLI published commit equals HEAD; source/core pins and this freeze verified against Git blobs",
        "timing": "all actual timing preserved; concurrent repeats are CPU-contended observations, not standalone performance claims"}}
    target.write_text(json.dumps(freeze, indent=2) + "\n")
    closure = dict(source_hashes)
    closure.update({"src/memory_book/" + rel: expected for rel, expected in dev["coreSourceHashes"].items()})
    closure.update(references)
    closure[str(target.relative_to(ROOT))] = sha(target)
    files = [{"path": rel, "sha256": expected, "bytes": (ROOT / rel).stat().st_size} for rel, expected in sorted(closure.items())]
    manifest = {"createdAt": datetime.now(timezone.utc).isoformat(), "status": "READY: immutable full source/evidence closure; full evaluation not started",
                "fullFreezeSha256": sha(target), "selected": chosen["name"], "files": files,
                "externalDataAndModels": "Exact hashes/byte lengths are in full-freeze.json; caches are not copied into this source closure",
                "selfPin": "This manifest is bound by the published Git commit and its publication receipt"}
    closure_target.write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({"fullFreezeSha256": sha(target), "publicationClosureSha256": sha(closure_target),
                      "sourcePins": len(source_hashes), "corePins": len(dev["coreSourceHashes"]), "referencePins": len(references),
                      "closureFiles": len(files), "selected": chosen["name"]}))

if __name__ == "__main__": main()
