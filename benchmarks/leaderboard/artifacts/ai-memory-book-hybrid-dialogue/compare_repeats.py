"""Rescore complete raw receipts and summarize every trial, without inference."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import statistics
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from replay_support import (
    BUNDLE,
    CORE_COMMIT,
    DATASET,
    FREEZE_SHA256,
    MEMOS_COMMIT,
    REPORT,
    SCORER,
    SOURCE_COMMIT,
    destination,
    digest,
    load_freeze,
    model_entries,
    node_version,
    overlaps,
    read_json,
    verify_inputs,
    write_json,
)

METRICS = {
    "hit_at_k": "hitRate",
    "evidence_recall_at_k": "evidenceRecall",
    "all_evidence_at_k": "allEvidenceRecall",
}


def require(condition: bool, message: str) -> None:
    """Validation must remain active under PYTHONOPTIMIZE=1."""
    if not condition:
        raise ValueError(message)


def finite(value: Any) -> bool:
    """Exclude bools and non-finite quantities from measured costs and scores."""
    return isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value)


def receipt_root(directory: Path) -> Path:
    """Accept a complete artifact itself or its enclosing trial directory."""
    directory = directory.resolve()
    if (directory / "complete/source-receipts.json").is_file():
        return directory / "complete"
    return directory


def inspect_trial(directory: Path, freeze: dict) -> dict:
    """Validate full-trial provenance before writing any audit outputs."""
    root = receipt_root(directory)
    summary = read_json(root / "results/measurement.json")
    receipts = read_json(root / "source-receipts.json")
    require(
        summary.get("complete") is True and summary.get("submittedQuestions") == 1986,
        "A complete 1,986-input trial is required",
    )
    require(
        summary.get("evaluation") == "shared-quality" and summary.get("k") == 10,
        "Wrong evaluation mode or retrieval depth",
    )
    shards = summary.get("shardMeasurements", [summary])
    require(
        isinstance(receipts, list) and len(receipts) == len(shards) and len(shards) in (1, 5),
        "Require all source receipts for one serial trial or five conversation-pair shards",
    )
    expected_models = {
        (family, name): (entry["bytes"], entry["sha256"], url)
        for family, name, entry, url in model_entries(freeze)
    }
    frozen_fields = (
        "sourceHashes",
        "coreSourceHashes",
        "coreCommit",
        "upstreamCommit",
        "datasetSha256",
        "metricsSha256",
    )
    coverage: set[int] = set()
    identities = set()
    commits = set()
    receipts_by_conversations = {}
    for receipt in receipts:
        require(
            receipt.get("status") == "verified_before_inference"
            and receipt.get("nativeBackendLoaded") is True,
            "Missing native source/model preflight receipt",
        )
        for key in frozen_fields:
            require(
                receipt.get(key) == freeze[key], "Receipt differs from frozen provenance: " + key
            )
        require(receipt.get("freezeSha256") == FREEZE_SHA256, "Wrong frozen candidate")
        require(
            receipt.get("totalShardsInThisSingleTrial") == len(shards), "Inconsistent shard count"
        )
        conversations = receipt.get("conversations", [])
        require(
            isinstance(conversations, list)
            and conversations
            and all(type(ci) is int and 0 <= ci < 10 for ci in conversations),
            "Invalid conversation coverage",
        )
        require(
            len(set(conversations)) == len(conversations)
            and not coverage.intersection(conversations),
            "Overlapping or duplicated conversation shards",
        )
        coverage.update(conversations)
        receipts_by_conversations[tuple(conversations)] = receipt
        require(
            type(receipt.get("trial")) is int and receipt["trial"] > 0, "Invalid trial identifier"
        )
        kind = receipt.get("executionKind", "github_actions")
        require(kind in ("github_actions", "local_reproduction"), "Unknown execution provenance")
        run_id = receipt.get("runId")
        attempt = str(receipt.get("runAttempt", ""))
        require(
            isinstance(run_id, str) and run_id and attempt.isdigit() and int(attempt) > 0,
            "Missing execution identity",
        )
        code_key = "workflowSha256" if kind == "github_actions" else "orchestratorSha256"
        require(
            bool(re.fullmatch(r"[0-9a-f]{64}", receipt.get(code_key, ""))),
            "Missing orchestrator identity",
        )
        identities.add((kind, run_id, attempt, receipt["trial"], receipt[code_key]))
        commit = receipt.get("sourceCommit", "")
        require(bool(re.fullmatch(r"[0-9a-f]{40}", commit)), "Invalid source commit")
        commits.add(commit)
        require(receipt.get("python", "").startswith("3.12."), "Wrong Python major/minor")
        require(
            all(
                receipt.get("packages", {}).get(name) == freeze["runtimePins"][name]
                for name in ("onnxruntime", "tokenizers", "numpy")
            ),
            "Wrong numerical runtime",
        )
        models = receipt.get("modelFiles", [])
        actual_models = {
            (item["family"], item["path"]): (item["bytes"], item["sha256"], item["url"])
            for item in models
        }
        require(
            actual_models == expected_models and len(models) == len(expected_models),
            "Wrong or duplicated model provenance",
        )
    require(coverage == set(range(10)), "Incomplete conversation coverage")
    require(len(identities) == 1 and len(commits) == 1, "Mixed executions within a single trial")
    for shard in shards:
        require(
            shard.get("mode") == "full"
            and shard.get("complete") is True
            and shard.get("evaluation") == "shared-quality",
            "Incomplete or wrong-mode shard",
        )
        require(
            tuple(shard["conversations"]) in receipts_by_conversations,
            "Missing matching shard receipt",
        )
        require(shard.get("hardware", {}).get("node", "").startswith("v24."), "Wrong Node runtime")
        for variant in ("baseline", "hybrid"):
            measured = shard["variants"][variant]
            for key in ("sourceHashes", "coreSourceHashes"):
                require(measured.get(key) == freeze[key], "Worker source receipt differs: " + key)
            require(measured.get("runtime", {}).get("memory_book") == "0.13.0", "Wrong worker core")
            require(
                all(
                    measured.get("runtime", {}).get(name) == freeze["runtimePins"][name]
                    for name in ("onnxruntime", "tokenizers", "numpy")
                ),
                "Wrong worker runtime",
            )
            if variant == "baseline":
                require(
                    all(
                        measured.get(key) is None
                        for key in ("latency", "seconds", "modelsSeconds", "indexSeconds")
                    ),
                    "Shared baseline timing must be unmeasured/null",
                )
            else:
                require(
                    all(
                        finite(measured.get(key)) and measured[key] >= 0
                        for key in ("seconds", "modelsSeconds", "indexSeconds")
                    ),
                    "Missing measured candidate costs",
                )
    for item in [summary, *shards]:
        for key in ("datasetSha256", "metricsSha256"):
            require(item.get(key) == freeze[key], "Wrong input hash in measurements")
        require(item.get("freezeSha256") == FREEZE_SHA256, "Wrong freeze in measurements")
    require(
        summary["variants"]["baseline"].get("latency") is None, "Baseline latency must remain null"
    )
    return {
        "root": root,
        "summary": summary,
        "receipts": receipts,
        "shards": shards,
        "identity": next(iter(identities)),
        "sourceCommit": next(iter(commits)),
    }


def audit_trial(trial: dict, source: Path, memos: Path, output: Path, node: str) -> dict:
    """Reconstruct original shard rows and invoke the unchanged frozen scorer."""
    lines = {}
    rank_hashes = {}
    for variant in ("baseline", "hybrid"):
        path = trial["root"] / "results" / f"{variant}-questions.jsonl"
        require(
            digest(path) == trial["summary"]["variants"][variant]["questionFileSha256"],
            "Complete raw question-file digest differs",
        )
        content = path.read_bytes().splitlines(keepends=True)
        parsed = [(json.loads(line), line) for line in content]
        require(
            len(parsed) == 1986 and all(line.endswith(b"\n") for _, line in parsed),
            "Truncated complete question rows",
        )
        lines[variant] = parsed
        canonical = json.dumps(
            [[row["questionId"], row["retrievedIds"]] for row, _ in parsed],
            ensure_ascii=False,
            separators=(",", ":"),
        )
        rank_hashes[variant] = hashlib.sha256(canonical.encode()).hexdigest()
    with tempfile.TemporaryDirectory(prefix="shard-audit-", dir=output.parent) as temporary:
        directories = []
        for index, shard in enumerate(trial["shards"]):
            directory = Path(temporary) / str(index)
            directory.mkdir()
            prefixes = tuple(f"conv{ci}_" for ci in shard["conversations"])
            for variant in ("baseline", "hybrid"):
                content = b"".join(
                    line for row, line in lines[variant] if row["questionId"].startswith(prefixes)
                )
                path = directory / f"{variant}-questions.jsonl"
                path.write_bytes(content)
                require(
                    digest(path) == shard["variants"][variant]["questionFileSha256"],
                    "Merged rows do not reproduce an original shard digest",
                )
            write_json(directory / "measurement.json", shard)
            directories.append(directory)
        subprocess.run(
            [
                node,
                str(source / REPORT / "aggregate_hybrid.mjs"),
                str(memos / DATASET),
                str(memos / SCORER),
                str(BUNDLE / "hybrid-freeze.json"),
                str(output),
                *map(str, directories),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
    rescored = read_json(output / "measurement.json")
    for variant in ("baseline", "hybrid"):
        original = trial["summary"]["variants"][variant]
        actual = rescored["variants"][variant]
        for key in (
            "at5",
            "at10",
            "perCategory",
            "latency",
            "questionFileSha256",
            "development01",
            "exposedRegression29",
        ):
            require(
                actual[key] == original[key],
                "Recorded summary does not match official raw-row rescore: " + key,
            )
        require(actual["at10"]["questionCount"] == 1982, "Wrong scoring denominator")
    for key, value in trial["summary"].get("paired", {}).items():
        require(rescored["paired"].get(key) == value, "Paired comparison differs from raw rows")
    return {
        "measurement": rescored,
        "rankHashes": rank_hashes,
        "sourceReceiptSha256": digest(trial["root"] / "source-receipts.json"),
        "originalMeasurementSha256": digest(trial["root"] / "results/measurement.json"),
        "sourceCommit": trial["sourceCommit"],
        "executionIdentity": list(trial["identity"]),
        "inputDirectory": str(trial["root"]),
        "rescoredDirectory": str(output),
    }


def stats(values: list[float]) -> dict:
    """Sample statistics over every supplied complete trial."""
    require(
        len(values) >= 3 and all(finite(value) for value in values),
        "Three finite measurements are required",
    )
    return {
        "mean": statistics.mean(values),
        "sampleStdDev": statistics.stdev(values),
        "min": min(values),
        "max": max(values),
        "values": values,
    }


def summarize(audits: list[dict]) -> dict:
    """Report all repeats and variability without selecting a preferred run."""
    measurements = [item["measurement"] for item in audits]
    result = {
        "status": "all requested complete trials independently rescored; no automatic promotion",
        "runs": len(audits),
        "submittedQuestionsPerRun": 1986,
        "scoreableQuestionsPerRun": 1982,
        "freezeSha256": FREEZE_SHA256,
        "reproductionSourceCommit": SOURCE_COMMIT,
        "coreCommit": CORE_COMMIT,
        "upstreamCommit": MEMOS_COMMIT,
        "variants": {},
        "trials": [
            {key: value for key, value in item.items() if key != "measurement"} for item in audits
        ],
        "scope": "Previously exposed public LoCoMo regression; no reader, judge or accepted rank",
        "timingDisclosure": "Baseline latency is null. Candidate per-trial p50 is computed across all 1,986 queries; the reported cost averages those trial p50s, not shard medians. Hosted shards may use different CPU models. Local serial reproductions have their own measured hardware costs.",
    }
    for variant in ("baseline", "hybrid"):
        metrics = {
            name: stats([item["variants"][variant]["at10"][key] for item in measurements])
            for name, key in METRICS.items()
        }
        categories = set(measurements[0]["variants"][variant]["perCategory"])
        require(
            all(
                set(item["variants"][variant]["perCategory"]) == categories for item in measurements
            ),
            "Different category populations across trials",
        )
        category_stats = {
            category: {
                key: stats(
                    [
                        item["variants"][variant]["perCategory"][category][key]
                        for item in measurements
                    ]
                )
                for key in ("hitAt10", "evidenceRecallAt10", "allEvidenceRecallAt10")
            }
            for category in sorted(categories)
        }
        subsets = {
            subset: {
                name: stats([item["variants"][variant][subset][key] for item in measurements])
                for name, key in METRICS.items()
            }
            for subset in ("development01", "exposedRegression29")
        }
        result["variants"][variant] = {
            "metrics": metrics,
            "perCategory": category_stats,
            "subsets": subsets,
            "orderedRankHashes": [item["rankHashes"][variant] for item in audits],
            "rankingsVary": len({item["rankHashes"][variant] for item in audits}) > 1,
        }
    candidate = result["variants"]["hybrid"]["metrics"]
    result["leaderboardMetrics"] = {name: entry["mean"] for name, entry in candidate.items()}
    result["leaderboardStddev"] = {name: entry["sampleStdDev"] for name, entry in candidate.items()}
    differences = [
        {
            name: item["variants"]["hybrid"]["at10"][key]
            - item["variants"]["baseline"]["at10"][key]
            for name, key in METRICS.items()
        }
        for item in measurements
    ]
    result["pairedDifferences"] = differences
    result["everyTrialPassesFrozenNonRegression"] = all(
        value >= -1e-12 for row in differences for value in row.values()
    )
    result["everyTrialStrictlyImprovesAllThree"] = all(
        value > 1e-12 for row in differences for value in row.values()
    )
    result["meanDifferences"] = {
        name: statistics.mean(row[name] for row in differences) for name in METRICS
    }
    result["pairedChangesByTrial"] = [item["paired"] for item in measurements]
    result["cost"] = {
        "baselineLatency": None,
        "tokensPerQuery": None,
        "candidateTrialP50Ms": stats(
            [item["variants"]["hybrid"]["latency"]["p50"] for item in measurements]
        ),
        "candidateIndexSeconds": stats(
            [
                sum(
                    shard["variants"]["hybrid"]["indexSeconds"]
                    for shard in item["shardMeasurements"]
                )
                for item in measurements
            ]
        ),
        "modelLoadSecondsSummedAcrossWorkers": stats(
            [
                sum(
                    shard["variants"]["hybrid"]["modelsSeconds"]
                    for shard in item["shardMeasurements"]
                )
                for item in measurements
            ]
        ),
    }
    return result


def main() -> None:
    """Validate a fresh audit output and exactly the requested complete repeats."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trials", nargs="+", type=Path)
    parser.add_argument(
        "--source",
        required=True,
        type=Path,
        help="Experiment checkout at the immutable source commit",
    )
    parser.add_argument(
        "--memos",
        required=True,
        type=Path,
        help="Input/scorer checkout at the immutable MemOS commit",
    )
    parser.add_argument("--output", required=True, type=Path, help="Fresh verification directory")
    parser.add_argument("--expected-runs", type=int, default=3)
    parser.add_argument("--node", default="node")
    args = parser.parse_args()
    require(
        args.expected_runs >= 3 and len(args.trials) == args.expected_runs,
        "Supply every requested complete trial, at least three",
    )
    paths = [path.resolve() for path in args.trials]
    require(
        not any(
            overlaps(first, second) for i, first in enumerate(paths) for second in paths[i + 1 :]
        ),
        "Repeated or overlapping input directories",
    )
    source, memos = args.source.resolve(), args.memos.resolve()
    output = destination(args.output, tuple([source, memos, *paths]))
    freeze = load_freeze()
    verify_inputs(source, memos, freeze)
    node_version(args.node)
    trials = [inspect_trial(path, freeze) for path in paths]
    identities = [item["identity"][:4] for item in trials]
    require(
        len(set(identities)) == len(identities), "The same execution was supplied more than once"
    )
    require(
        sorted(item["identity"][3] for item in trials) == list(range(1, args.expected_runs + 1)),
        "All sequential requested trials must be included",
    )
    trials.sort(key=lambda item: item["identity"][3])
    output.parent.mkdir(parents=True, exist_ok=True)
    output.mkdir(exist_ok=False)
    audits = [
        audit_trial(trial, source, memos, output / f"trial-{trial['identity'][3]}", args.node)
        for trial in trials
    ]
    report = summarize(audits)
    write_json(output / "three-trial-verification.json", report)
    print(
        json.dumps(
            {
                "runs": report["runs"],
                "metrics": report["leaderboardMetrics"],
                "stddev": report["leaderboardStddev"],
                "everyTrialPassesFrozenNonRegression": report[
                    "everyTrialPassesFrozenNonRegression"
                ],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
