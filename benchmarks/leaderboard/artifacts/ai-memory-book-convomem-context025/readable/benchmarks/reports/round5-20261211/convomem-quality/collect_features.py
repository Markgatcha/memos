"""Collect one unchanged source-only hybrid feature pass for the frozen dev split."""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import gzip
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import platform
import sys
from time import perf_counter
import uuid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "benchmarks/reports/round4-20261211/convomem"))
from native_worker import cap_for_count, require, source_count
from benchmarks.dialogue_multihop import HybridDialogue

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def utc():
    return datetime.now(timezone.utc).isoformat()

def original_transfer():
    path = ROOT / "benchmarks/reports/round4-20261211/convomem/hybrid-transfer/transfer_worker.py"
    spec = importlib.util.spec_from_file_location("preserved_convo_transfer", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def collect(query, reranker, embedding, selection):
    count = source_count(query)
    cap = cap_for_count(count)
    began = perf_counter()
    engine = HybridDialogue(reranker, embedding, selection)
    ordinal_map, expected = [], {}
    try:
        for original_ordinal, session in enumerate(query["sessions"]):
            if not session:
                continue
            ordinal = len(ordinal_map)
            ordinal_map.append(original_ordinal)
            engine.add([(m["speaker"], m["text"]) for m in session])
            expected[ordinal] = [{"role": "user", "content": f"{m['speaker']}: {m['text']}"} for m in session]
        engine.flush()
        coordinates = {(s, t) for s, rows in expected.items() for t in range(len(rows))}
        require(len(engine.keys) == count and set(engine.keys.values()) == coordinates, "Original page/source bijection changed")
        require(set(engine.raw) == coordinates and set(engine._vector_keys) == coordinates, "Original/semantic source coverage changed")
        rows = list(engine.book.db.execute("SELECT external_id,project_id,raw_json FROM sessions"))
        require(len(rows) == len(expected), "Fresh source store count changed")
        seen = set()
        for row in rows:
            ordinal = int(row["external_id"])
            require(row["project_id"] == "chat" and ordinal in expected and ordinal not in seen, "Source scope changed")
            seen.add(ordinal)
            require(json.loads(row["raw_json"])["messages"] == expected[ordinal], "Original source text changed")
        for (s, t), (speaker, text) in engine.raw.items():
            require(f"{speaker}: {text}" == expected[s][t]["content"], "Model source text changed")
        index_ms = (perf_counter() - began) * 1000
        tick = perf_counter()
        if cap and engine.turns:
            features = engine.hybrid_features(query["question"])
        else:
            features = dict(positions=[], lexical=[], own=[], context=[],
                            lexical_ranks=[], dense_ranks=[], baseline_count=0)
        feature_ms = (perf_counter() - tick) * 1000
        positions = [tuple(p) for p in features["positions"]]
        require(len(positions) <= min(80, count) and len(set(positions)) == len(positions), "Candidate count or uniqueness changed")
        require(all(p in coordinates and all(type(v) is int for v in p) for p in positions), "Candidate outside original source")
        require(all(math.isfinite(v) for name in ("lexical", "own", "context") for v in features[name]), "Non-finite relevance feature")
        return {"sourceMessages": count, "indexedMessages": len(engine.keys),
                "semanticSources": len(set(engine._vector_keys)), "sourceAudit": True,
                "effectiveCap": cap, "originalOrdinals": ordinal_map,
                "indexLatencyMs": index_ms, "featureLatencyMs": feature_ms, "features": features}
    finally:
        engine.close()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-input", type=Path, required=True)
    parser.add_argument("--freeze", type=Path, required=True)
    parser.add_argument("--model-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    freeze = json.loads(args.freeze.read_bytes())
    require(freeze["variant"] == "convomem-quality-development", "Wrong freeze")
    require(sha(args.source_input) == freeze["inputs"]["sourceOnly"]["sha256"], "Source-only input changed")
    require(not args.output.exists() and not args.output.is_symlink(), "New output directory required")
    resolved = args.output.resolve()
    for protected in (args.source_input.resolve(), args.freeze.resolve(), args.model_root.resolve()):
        require(resolved != protected and resolved not in protected.parents and protected not in resolved.parents, "Output aliases input or model")
    queries = json.loads(args.source_input.read_bytes())
    require(len(queries) == 525, "Original complete input file required")
    for query in queries:
        source_count(query)
    indices = freeze["developmentIndices"]
    require(indices == sorted(set(indices)) and len(indices) == 105, "Complete frozen dev split required")
    reranker, embedding, selection, model_ms = original_transfer().load_models(freeze, args.model_root)
    require(sys.version == freeze["runtime"]["python"], "Full Python runtime identity changed")
    args.output.mkdir(parents=True, exist_ok=False)
    identity = {"executionId": str(uuid.uuid4()), "pid": os.getpid(), "startedAt": utc(),
                "freezeSha256": sha(args.freeze), "sourceOnlySha256": sha(args.source_input),
                "developmentIndices": indices, "inputQuestions": len(indices), "modelLoadMs": model_ms,
                "runtime": freeze["runtime"], "platform": platform.platform(),
                "featurePolicy": "unchanged original HybridDialogue; no evaluation input read"}
    (args.output / "started.json").write_text(json.dumps(identity, indent=2) + "\n")
    started = perf_counter()
    target = args.output / "features.jsonl.gz"
    messages = 0
    with target.open("xb") as raw:
        with gzip.GzipFile(fileobj=raw, mode="wb", filename="", mtime=0, compresslevel=9) as stream:
            for completed, index in enumerate(indices, 1):
                row = {"index": index, **collect(queries[index], reranker, embedding, selection)}
                stream.write((json.dumps(row, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode())
                stream.flush()
                messages += row["sourceMessages"]
                if completed % 10 == 0 or completed == len(indices):
                    print(json.dumps({"completed": completed, "total": len(indices), "elapsedSeconds": perf_counter() - started}), flush=True)
    completion = {**identity, "completedAt": utc(), "durationMs": (perf_counter() - started) * 1000,
                  "sourceMessages": messages, "featuresSha256": sha(target),
                  "status": "Complete105 frozen source-only feature queries; all sources audited"}
    (args.output / "completion.json").write_text(json.dumps(completion, indent=2) + "\n")

if __name__ == "__main__":
    main()
