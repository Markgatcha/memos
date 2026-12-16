"""Rescore archived ConvoMem attempts without native code, models or inference."""

from __future__ import annotations

import argparse
import gzip
import json
import shutil
import subprocess
from pathlib import Path

from convomem_support import (
    BUNDLE,
    FREEZES,
    destination,
    digest,
    make_mirror,
    original_freezes,
    require,
    support,
    verify_inputs,
    verify_source,
)


def compare_derived(actual: dict, expected: dict) -> None:
    """Allow compression-library byte differences while requiring identical result content."""

    def projection(value):
        if isinstance(value, dict):
            return {key: projection(item) for key, item in value.items() if key != "scoredSha256"}
        if isinstance(value, list):
            return [projection(item) for item in value]
        return value

    require(
        projection(actual) == projection(expected),
        "Recomputed official results differ from archived content",
    )


def main() -> None:
    """Audit every archived attempt with its original freeze and unchanged scorer."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--cache", required=True, type=Path)
    parser.add_argument("--archived", type=Path, default=BUNDLE / "archived")
    parser.add_argument("--variant", choices=("native", "hybrid", "all"), default="all")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    source, cache, archived = args.source.resolve(), args.cache.resolve(), args.archived.resolve()
    output = destination(args.output, (source, cache, archived))
    freezes = original_freezes()
    verify_source(source, freezes)
    verify_inputs(cache, freezes)
    support.node_version("node")
    variants = ("native", "hybrid") if args.variant == "all" else (args.variant,)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.mkdir(exist_ok=False)
    verification = {
        "status": "All requested archived attempts independently rescored",
        "freshInference": False,
        "referenceFreezeUnchanged": True,
        "variants": {},
    }
    for variant in variants:
        original = freezes[variant]
        existing = archived / variant
        directories = sorted(path for path in existing.glob("trial-*") if path.is_dir())
        require(
            [path.name for path in directories] in (["trial-1"], ["trial-1", "trial-2", "trial-3"]),
            "Retain exactly the predeclared one-or-three complete attempts; partial populations cannot be summarized",
        )
        require(
            variant != "native" or len(directories) == 3,
            "Native protocol requires three complete trials",
        )
        directory = make_mirror(source, output / variant, original, variant, original)
        for trial in directories:
            completion = support.read_json(trial / "completion.json")
            require(
                completion["freezeSha256"] == FREEZES[variant],
                "Archived receipt was rebound to a different freeze",
            )
            require(completion["inputQuestions"] == 525, "Incomplete archived trial")
            require(
                completion["sourceOnlySha256"] == original["inputs"]["sourceOnly"]["sha256"],
                "Archived source-only input changed",
            )
            require(
                completion["rawSha256"] == digest(trial / "retrieval.jsonl"),
                "Archived retrieval hash changed",
            )
            if variant == "native":
                require(
                    completion["runtime"]["nativeBinarySha256"]
                    == original["runtime"]["nativeBinarySha256"],
                    "Archived native binary identity changed",
                )
            target = directory / trial.name
            target.mkdir()
            for name in ("started.json", "completion.json", "retrieval.jsonl"):
                shutil.copyfile(trial / name, target / name)
        if variant == "native":
            command = ["node", str(directory / "score_runs.mjs"), str(cache), str(directory)]
        else:
            command = ["node", str(directory / "audit_and_score.mjs"), str(cache), "summary"]
        subprocess.run(command, check=True, capture_output=True, text=True)
        summary = support.read_json(directory / "summary.json")
        compare_derived(summary, support.read_json(existing / "summary.json"))
        rows = []
        for trial in directories:
            if variant == "hybrid":
                compare_derived(
                    support.read_json(directory / trial.name / "audit.json"),
                    support.read_json(trial / "audit.json"),
                )
            rebuilt = directory / trial.name / "scored.json.gz"
            reference = trial / "scored.json.gz"
            require(
                gzip.decompress(rebuilt.read_bytes()) == gzip.decompress(reference.read_bytes()),
                "Official per-question content differs",
            )
            rows.append(
                {
                    "trial": trial.name,
                    "rawSha256": digest(trial / "retrieval.jsonl"),
                    "archivedScoredSha256": digest(reference),
                    "rescoredSha256": digest(rebuilt),
                    "compressedBytesIdentical": digest(reference) == digest(rebuilt),
                    "uncompressedScoreContentIdentical": True,
                }
            )
        verification["variants"][variant] = {
            "originalFreezeSha256": FREEZES[variant],
            "completeTrials": len(directories),
            "trials": rows,
            "summary": summary,
        }
    support.write_json(output / "archived-verification.json", verification)
    print(
        json.dumps(
            {
                "verified": True,
                "freshInference": False,
                "completeTrials": {
                    name: item["completeTrials"] for name, item in verification["variants"].items()
                },
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
