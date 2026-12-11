"""Compare all source/ranking receipts and quality metrics, including under python -O."""
import sys
sys.dont_write_bytecode = True
import argparse
import gzip
import hashlib
import json
from pathlib import Path

from artifact_io import load_json, require


def digest(value):
    return hashlib.sha256(json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def records(measurement_path, run):
    name = run["file"]
    require(Path(name).name == name, "Run file must be a local filename")
    with gzip.open(measurement_path.parent / name, "rt", encoding="utf-8") as source:
        rows = [json.loads(line) for line in source if line.strip()]
    require(len(rows) == 500 and len({r["questionId"] for r in rows}) == 500, "Expected500 unique question receipts")
    require(sum(r["questionId"].endswith("_abs") for r in rows) == 30, "Expected30 abstention receipts")
    require(all(r["ordinal"] == i for i, r in enumerate(rows)), "Question ordinals drifted")
    require(digest([r["questionId"] for r in rows]) == run["questionOrderSha256"], "Question order digest does not match receipts")
    names = {"native", "personal"}
    require(set(run["methods"]) == names and all(set(r["retrievedIds"]) == names for r in rows), "Method set differs from frozen submission")
    for method in sorted(names):
        require(all(isinstance(r["retrievedIds"][method], list) and len(r["retrievedIds"][method]) <= 20 and
                    len(set(r["retrievedIds"][method])) == len(r["retrievedIds"][method]) for r in rows), "Invalid distinct session depth")
        ranking = [{"questionId":r["questionId"], "retrievedIds":r["retrievedIds"][method]} for r in rows]
        require(digest(ranking) == run["methods"][method]["rankingSha256"], f"Ranking digest does not match receipts: {method}")
    return [{key:r[key] for key in ("ordinal", "questionId", "category", "relevantIds", "corpusSize", "retrievedIds")} for r in rows]


def check_replay(expected_path, actual_path):
    expected_path, actual_path = Path(expected_path), Path(actual_path)
    expected, actual = load_json(expected_path), load_json(actual_path)
    require(len(expected["runs"]) >= 3, "At least three reference runs required")
    require(len(actual["runs"]) == len(expected["runs"]), "Expected exactly the declared number of fresh runs")
    require(actual["topK"] == expected["topK"] == 20, "K changed")
    require(actual["freeze"] == expected["freeze"], "Original freeze differs")
    require(actual["sourceEnvironment"] == expected["sourceEnvironment"], "Pinned source metadata differs")
    expected_names = [r["file"] for r in expected["runs"]]
    actual_names = [r["file"] for r in actual["runs"]]
    require(len(set(actual_names)) == len(actual_names) and actual_names == expected_names, "Run list/order differs")
    for reference, result in zip(expected["runs"], actual["runs"]):
        require(records(expected_path, reference) == records(actual_path, result), f"Source/ranking receipt drift: {result['file']}")
        for key in ("questions", "corpusMin", "corpusMax", "questionOrderSha256"):
            require(result[key] == reference[key], f"Run metadata drift: {key}")
        for method in ("native", "personal"):
            a, b = reference["methods"][method], result["methods"][method]
            for key in ("full", "holdout", "dev", "categories", "abstentions", "rankingSha256", "returnedDepthMin", "returnedDepthMax"):
                require(a[key] == b[key], f"Metric/ranking drift: {method} {result['file']} {key}")
    require(actual["repeats"] == expected["repeats"], "Repeat summaries drifted")
    require(all(actual["repeats"][name]["identicalRankings"] for name in ("native", "personal")), "Repeated rankings differ")
    return {"replayVerified":True, "methods":["native", "personal"], "runs":len(actual["runs"]),
            "requirement":"exact original source fields, complete rankings, metric slices, and repeat agreement"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("expected", type=Path)
    parser.add_argument("actual", type=Path)
    args = parser.parse_args()
    print(json.dumps(check_replay(args.expected, args.actual)))


if __name__ == "__main__":
    main()
