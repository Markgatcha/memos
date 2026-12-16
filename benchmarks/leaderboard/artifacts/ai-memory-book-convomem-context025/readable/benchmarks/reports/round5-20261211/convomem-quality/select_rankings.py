"""Apply all seven frozen selectors to the same audited source-only features."""
from __future__ import annotations
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(ROOT))
from benchmarks.dialogue_multihop import HybridSelection, select_hybrid

def require(value, reason):
    if not value:
        raise ValueError(reason)

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-input", required=True, type=Path)
    parser.add_argument("--freeze", required=True, type=Path)
    parser.add_argument("--features", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    freeze = json.loads(args.freeze.read_bytes())
    require(not args.output.exists() and not args.output.is_symlink(), "Use a fresh output file")
    require(sha(args.source_input) == freeze["inputs"]["sourceOnly"]["sha256"], "Source-only file changed")
    for name, expected in freeze["sourceHashes"].items():
        require(sha(ROOT / name) == expected, "Frozen source changed: " + name)
    complete = json.loads((args.features.parent / "completion.json").read_bytes())
    require(complete["freezeSha256"] == sha(args.freeze) and complete["featuresSha256"] == sha(args.features), "Feature receipt identity changed")
    records = [json.loads(line) for line in gzip.decompress(args.features.read_bytes()).splitlines()]
    indices = freeze["developmentIndices"]
    require([row["index"] for row in records] == indices and len(records) == 105, "Missing, repeated or reordered dev features")
    sources = json.loads(args.source_input.read_bytes())
    results = {candidate["name"]: [] for candidate in freeze["candidates"]}
    for record in records:
        index = record["index"]
        source = sources[index]
        originals = [(si, ti) for si, session in enumerate(source["sessions"]) for ti in range(len(session))]
        count = len(originals)
        require(record["sourceMessages"] == record["indexedMessages"] == record["semanticSources"] == count, "Source/semantic coverage changed")
        require(record["sourceAudit"] is True and record["effectiveCap"] == min(10, max(0, count - 1)), "Source audit or budget changed")
        ordinals = [si for si, session in enumerate(source["sessions"]) if session]
        require(record["originalOrdinals"] == ordinals, "Session-ordinal map changed")
        features = record["features"]
        require(set(features) == {"positions", "lexical", "own", "context", "lexical_ranks", "dense_ranks", "baseline_count"}, "Unexpected feature fields")
        positions = [tuple(p) for p in features["positions"]]
        require(len(positions) <= min(80, count) and len(set(positions)) == len(positions), "Candidate uniqueness/bound changed")
        for p in positions:
            require(len(p) == 2 and all(type(v) is int for v in p), "Invalid source coordinate")
            require(0 <= p[0] < len(ordinals) and 0 <= p[1] < len(source["sessions"][ordinals[p[0]]]), "Cross-scope candidate")
        for candidate in freeze["candidates"]:
            selected = select_hybrid(source["question"], **features,
                                     selection=HybridSelection(**candidate["selection"]), limit=record["effectiveCap"])
            coordinates = [[ordinals[si], ti] for si, ti in selected]
            require(len(coordinates) <= record["effectiveCap"] and len({tuple(p) for p in coordinates}) == len(coordinates), "Duplicate or over-budget selection")
            require(all(tuple(p) in originals for p in coordinates), "Selected source outside original input")
            results[candidate["name"]].append({"index": index, "sourceMessages": count,
                "effectiveCap": record["effectiveCap"], "sourceAudit": True, "coordinates": coordinates})
    result = {"freezeSha256": sha(args.freeze), "featuresSha256": sha(args.features),
              "sourceOnlySha256": sha(args.source_input), "inputQuestions": len(indices),
              "sharedFeatureExecution": complete["executionId"], "perCandidateLatencyMeasured": False,
              "candidates": results}
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        stream.write("\n")
    print(json.dumps({"candidates": list(results), "inputsEach": len(indices), "modelInferenceCallsThisStep": 0}))

if __name__ == "__main__":
    main()
