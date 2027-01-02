"""Count exact cold-cache batch reuse on source-only inputs, with zero inference."""
from __future__ import annotations

import argparse
from collections import OrderedDict
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sys
from time import perf_counter

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT))
from exact_batch_cache import ExactBatchSemanticModel


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-input", required=True, type=Path)
    parser.add_argument("--embedding-root", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.output.exists() or args.output.is_symlink():
        raise ValueError("Use a new report path")
    queries = json.loads(args.source_input.read_bytes())
    if type(queries) is not list or len(queries) != 525:
        raise ValueError("Expected all 525 original inputs")
    frozen = json.loads((ROOT / "benchmarks/reports/round4-20261211/convomem/freeze.json").read_bytes())
    if sha(args.source_input) != frozen["inputs"]["sourceOnly"]["sha256"]:
        raise ValueError("Source-only input differs from the preserved input")
    # A real verified session is initialized only to bind the exact model and
    # session settings. Neither _encode nor session.run is ever called here.
    model = ExactBatchSemanticModel(args.embedding_root)
    lru = OrderedDict()
    used = peak = peak_entries = 0
    counts = {kind: {"batches": 0, "hits": 0, "rows": 0, "avoided_rows": 0,
                     "input_tensor_bytes": 0, "avoided_input_tensor_bytes": 0,
                     "normalized_result_bytes": 0, "avoided_normalized_result_bytes": 0}
              for kind in ("source", "query")}
    evictions = oversize = 0
    cases = []
    source_messages = 0
    source_corpus_hashes = set()

    def count(encodings, kind):
        nonlocal used, peak, peak_entries, evictions, oversize
        if not encodings:
            return False
        key, input_bytes = model._input_key(encodings)
        output_bytes = len(encodings) * 384 * 4
        values = counts[kind]
        values["batches"] += 1
        values["rows"] += len(encodings)
        values["input_tensor_bytes"] += input_bytes
        values["normalized_result_bytes"] += output_bytes
        previous = lru.pop(key, None)
        if previous is not None:
            lru[key] = previous
            values["hits"] += 1
            values["avoided_rows"] += len(encodings)
            values["avoided_input_tensor_bytes"] += input_bytes
            values["avoided_normalized_result_bytes"] += output_bytes
            return True
        size = len(key) + output_bytes
        if size > model.max_cached_bytes:
            oversize += 1
            return False
        while lru and (used + size > model.max_cached_bytes or len(lru) >= model.max_entries):
            old_key, old_bytes = lru.popitem(last=False)
            used -= len(old_key) + old_bytes
            evictions += 1
        lru[key] = output_bytes
        used += size
        peak = max(peak, used)
        peak_entries = max(peak_entries, len(lru))
        return False

    started = perf_counter()
    for index, query in enumerate(queries):
        if set(query) != {"question", "sessions"} or not isinstance(query["question"], str):
            raise ValueError("Non-source fields found")
        pending = []
        messages = 0
        before = {kind: dict(values) for kind, values in counts.items()}
        source_corpus_hashes.add(hashlib.sha256(json.dumps(query["sessions"], ensure_ascii=False,
                                                         separators=(",", ":")).encode()).hexdigest())
        for session in query["sessions"]:
            for message in session:
                if set(message) != {"speaker", "text"} or any(not isinstance(v, str) for v in message.values()):
                    raise ValueError("Non-source message fields found")
                messages += 1
                for _, _, encoding in model._windows(f"{message['speaker']}: {message['text']}"):
                    pending.append(encoding)
                    if len(pending) == 32:
                        count(pending, "source")
                        pending.clear()
        count(pending, "source")
        if messages > 1:
            count([window for _, _, window in model._windows(query["question"])], "query")
        source_messages += messages
        cases.append({"index": index, "source_messages": messages,
                      **{kind: {key: value - before[kind][key] for key, value in values.items()}
                         for kind, values in counts.items()}})
    source = counts["source"]
    fraction = source["avoided_rows"] / source["rows"] if source["rows"] else 0
    result = {
        "status": "Source-only exact-batch reuse screening complete",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "actual_model_inference_calls": 0,
        "actual_retrieval_queries": 0,
        "source_only_input_sha256": sha(args.source_input),
        "input_questions": len(queries),
        "source_messages": source_messages,
        "distinct_complete_source_corpora": len(source_corpus_hashes),
        "model": model.identity,
        "runtime": model.runtime,
        "settings": json.loads(model._context_bytes),
        "fixed_max_cached_bytes": model.max_cached_bytes,
        "fixed_max_entries": model.max_entries,
        "peak_accounted_bytes": peak,
        "peak_entries": peak_entries,
        "final_accounted_bytes": used,
        "evictions": evictions,
        "oversize": oversize,
        "counts": counts,
        "source_rows_avoided_fraction": fraction,
        "predeclared_minimum_source_rows_avoided_fraction": 0.10,
        "screen_passed": fraction >= 0.10,
        "elapsed_screen_seconds": perf_counter() - started,
        "source_files": {name: sha(Path(__file__).parent / name) for name in (
            "PERFORMANCE-PLAN.md", "exact_batch_cache.py", "test_exact_batch_cache.py", "screen_batch_reuse.py")},
        "cases": cases,
        "limits": ["No runtime speed or quality result is produced by this counting screen.",
                   "The LRU accounts for complete tensor-key bytes plus expected normalized float32 vector bytes; Python metadata is separate.",
                   "The original full source order and 32-window batches are preserved; no source IDs, gold, answers or category labels are read.",
                   "Only this fixed 64 MiB / 1024-entry candidate is screened; no budget selection occurs on this public sample."],
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({key: result[key] for key in ("input_questions", "source_messages", "distinct_complete_source_corpora",
                                                  "source_rows_avoided_fraction", "screen_passed", "peak_accounted_bytes",
                                                  "elapsed_screen_seconds")}))
    print(json.dumps(counts))


if __name__ == "__main__":
    main()
