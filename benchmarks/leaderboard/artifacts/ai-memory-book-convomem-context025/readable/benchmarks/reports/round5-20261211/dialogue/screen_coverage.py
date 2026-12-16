"""Audit shortcut eligibility using source-only data, with zero model inference."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sys
from time import perf_counter

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "benchmarks/reports/round4-20261211/convomem"))
from native_worker import cap_for_count, source_count
from benchmarks.dialogue_multihop import HybridSelection
from memory_book.semantic import SemanticModel
from covered_lexical import CoveredLexicalDialogue


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-input", required=True, type=Path)
    parser.add_argument("--embedding-root", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.output.exists() or args.output.is_symlink():
        raise ValueError("Choose a fresh report path")
    freeze = json.loads((ROOT / "benchmarks/reports/round4-20261211/convomem/hybrid-transfer/freeze.json").read_bytes())
    if digest(args.source_input) != freeze["inputs"]["sourceOnly"]["sha256"]:
        raise ValueError("Original source-only inputs changed")
    queries = json.loads(args.source_input.read_bytes())
    if type(queries) is not list or len(queries) != 525:
        raise ValueError("All 525 original inputs are required")
    selection = HybridSelection(**freeze["selection"])
    # Session initialization verifies the exact model/tokenizer, but only
    # tokenizer windows are used. No inference method is called.
    embedding = SemanticModel(args.embedding_root)
    cases, reasons = [], Counter()
    totals = {"sources": 0, "windows": 0, "eligible_questions": 0,
              "eligible_sources": 0, "eligible_windows": 0}
    started = perf_counter()
    for index, query in enumerate(queries):
        count = source_count(query)
        cap = cap_for_count(count)
        engine = CoveredLexicalDialogue(None, None, selection)
        try:
            windows = 0
            for session in query["sessions"]:
                if not session:
                    continue
                engine.add([(message["speaker"], message["text"]) for message in session])
                windows += sum(len(embedding._windows(f"{message['speaker']}: {message['text']}"))
                               for message in session)
            engine.flush()
            eligible, reason, baseline, lexical = engine.shortcut_eligibility(query["question"], cap)
            if engine._vectors is not None or engine._vector_keys:
                raise ValueError("Screen unexpectedly built semantic state")
            if len(engine.keys) != count:
                raise ValueError("Original source count changed")
            reasons[reason] += 1
            totals["sources"] += count
            totals["windows"] += windows
            if eligible:
                totals["eligible_questions"] += 1
                totals["eligible_sources"] += count
                totals["eligible_windows"] += windows
            cases.append({"index": index, "sources": count, "windows": windows,
                          "cap": cap, "eligible": eligible, "reason": reason,
                          "lexical_candidates_when_checked": len(baseline)})
        finally:
            engine.close()
    fraction = totals["eligible_windows"] / totals["windows"]
    result = {"status": "Complete source-only coverage screen", "created_at": datetime.now(timezone.utc).isoformat(),
              "source_only_sha256": digest(args.source_input), "input_questions": len(queries),
              "actual_model_inference_calls": 0, "actual_hybrid_retrieval_queries": 0,
              "selection": freeze["selection"], "returned_cap": "min(10,max(0,N-1))",
              "model": embedding.identity, "runtime": embedding.runtime,
              "counts": totals, "reasons": dict(reasons),
              "source_windows_omitted_fraction": fraction,
              "predeclared_minimum_fraction": 0.10, "screen_passed": fraction >= 0.10,
              "elapsed_seconds": perf_counter() - started,
              "source_files": {name: digest(Path(__file__).parent / name)
                               for name in ("COVERAGE-PLAN.md", "covered_lexical.py", "screen_coverage.py")},
              "cases": cases,
              "limits": ["No gold, answers, categories, reference ranks or evaluator input were read.",
                         "Original source stores and original lexical candidates were built; no model inference or hybrid search was run.",
                         "Eligibility and window counts do not themselves establish a measured runtime gain or quality parity."]}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({key: result[key] for key in ("counts", "reasons", "source_windows_omitted_fraction",
                                                  "screen_passed", "elapsed_seconds")}))


if __name__ == "__main__":
    main()
