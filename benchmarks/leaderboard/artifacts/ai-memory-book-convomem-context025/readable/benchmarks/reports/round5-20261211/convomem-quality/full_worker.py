"""Fresh full historical ConvoMem regression for one development-selected policy."""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
from time import perf_counter
import uuid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(HERE))
from collect_features import original_transfer, sha
sys.path.insert(0, str(ROOT / "benchmarks/reports/round4-20261211/convomem"))
from native_worker import require, source_count


def utc():
    return datetime.now(timezone.utc).isoformat()


def verify_published_source(commit, freeze, freeze_path):
    require(re.fullmatch(r"[0-9a-f]{40}", commit) is not None, "An exact published commit SHA is required")
    head = subprocess.check_output(["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip()
    require(head == commit, "Checkout HEAD differs from the published source commit")
    pins = dict(freeze["sourceHashes"])
    pins.update({"src/memory_book/" + rel: value for rel, value in freeze["coreSourceHashes"].items()})
    pins[str(freeze_path.resolve().relative_to(ROOT))] = sha(freeze_path)
    for rel, expected in pins.items():
        blob = subprocess.check_output(["git", "-C", str(ROOT), "show", commit + ":" + rel])
        require(hashlib.sha256(blob).hexdigest() == expected, "Published source differs: " + rel)
    return {"sourceCommit": commit, "publishedPinnedFilesVerified": len(pins)}


def verify_continuation(out, trial, freeze_sha, source_commit):
    if trial == 1:
        return
    first = out.parent / "trial-1"
    gate = json.loads((first / "audit.json").read_bytes())
    complete = json.loads((first / "completion.json").read_bytes())
    require(gate["freezeSha256"] == freeze_sha and gate["hybridImprovementGate"] is True,
            "Trial 1 must pass all-three non-regression and at-least-one strict improvement")
    require(gate["sourceCommit"] == source_commit == complete["sourceCommit"], "Trial 1 published source identity differs")
    require(gate["rawSha256"] == complete["rawSha256"] == sha(first / "retrieval.jsonl"),
            "Trial 1 gate no longer binds preserved actual raw evidence")
    require(complete["freezeSha256"] == freeze_sha and complete["inputQuestions"] == 525,
            "Trial 1 does not bind a complete run of the same freeze")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-input", type=Path, required=True)
    parser.add_argument("--freeze", type=Path, required=True)
    parser.add_argument("--model-root", type=Path, required=True)
    parser.add_argument("--source-commit", required=True)
    parser.add_argument("--trial", type=int, choices=(1, 2, 3), required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    freeze = json.loads(args.freeze.read_bytes())
    require(freeze["variant"] == "convomem-quality-full-regression", "Wrong full regression freeze")
    require(freeze["developmentDecision"]["gatePassed"] is True, "Development gate has not passed")
    source_raw = args.source_input.read_bytes()
    require(hashlib.sha256(source_raw).hexdigest() == freeze["inputs"]["sourceOnly"]["sha256"], "Source-only input changed")
    queries = json.loads(source_raw)
    require(type(queries) is list and len(queries) == 525, "Complete original 525 source-only inputs required")
    for query in queries:
        source_count(query)
    require(sum(source_count(q) for q in queries) == 24696, "Complete original message population required")
    require(not args.out.exists() and not args.out.is_symlink(), "Output must be new; preserve prior trials")
    out = args.out.resolve()
    require(out.name == f"trial-{args.trial}", "Output trial label differs")
    for protected in (args.source_input.resolve(), args.freeze.resolve(), args.model_root.resolve()):
        require(out != protected and out not in protected.parents and protected not in out.parents, "Output aliases a protected input/model path")
    freeze_sha = sha(args.freeze)
    published = verify_published_source(args.source_commit, freeze, args.freeze)
    verify_continuation(out, args.trial, freeze_sha, args.source_commit)
    transfer = original_transfer()
    reranker, embedding, selection, model_ms = transfer.load_models(freeze, args.model_root)
    require(sys.version == freeze["runtime"]["python"], "Full Python identity changed")
    args.out.mkdir(parents=True, exist_ok=False)
    identity = {"trial": args.trial, "executionId": str(uuid.uuid4()), "pid": os.getpid(),
                "startedAt": utc(), "freezeSha256": freeze_sha,
                "sourceOnlySha256": hashlib.sha256(source_raw).hexdigest(),
                "modelLoadMs": model_ms, **published,
                "runtime": {"python": sys.version, "platform": platform.platform(),
                 **{name: importlib.metadata.version(name) for name in ("onnxruntime", "tokenizers", "numpy")}},
                "policy": "fresh full inference; original query_once; no development feature replay; Convo-specific selected policy"}
    (out / "started.json").write_text(json.dumps(identity, indent=2) + "\n")
    started = perf_counter()
    raw_path = out / "retrieval.jsonl"
    with raw_path.open("x", encoding="utf-8") as stream:
        for index, query in enumerate(queries):
            row = {"index": index, **transfer.query_once(query, reranker, embedding, selection)}
            stream.write(json.dumps(row, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n")
            stream.flush()
            if (index + 1) % 25 == 0:
                print(json.dumps({"trial": args.trial, "completed": index + 1, "total": 525,
                                  "elapsedSeconds": perf_counter() - started}), flush=True)
    completion = {**identity, "completedAt": utc(), "inputQuestions": 525,
                  "durationMs": (perf_counter() - started) * 1000, "rawSha256": sha(raw_path),
                  "status": "Complete: all 525 fresh source-only queries; full public historical regression"}
    (out / "completion.json").write_text(json.dumps(completion, indent=2) + "\n")
    print(json.dumps({"trial": args.trial, "completed": 525, "durationMs": completion["durationMs"]}), flush=True)


if __name__ == "__main__":
    main()
