"""Exercise portable receipt guards against one real archived trial; no inference."""

from __future__ import annotations

import argparse
import copy
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import compare_repeats as replay
import replay_support as support


def main() -> None:
    """Run bounded corruption/alias checks and retain their actual outcomes."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--memos", required=True, type=Path)
    parser.add_argument("--trial", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    source, memos = args.source.resolve(), args.memos.resolve()
    trial_path = replay.receipt_root(args.trial)
    freeze = support.load_freeze()
    support.verify_inputs(source, memos, freeze)
    support.node_version("node")
    if args.output.exists() or args.output.is_symlink():
        raise ValueError("Use a fresh checks receipt")
    if any(support.overlaps(args.output.resolve(), path) for path in (source, memos, trial_path)):
        raise ValueError("Check receipt aliases an input")
    checks = []

    def passed(name: str) -> None:
        checks.append({"name": name, "passed": True})

    def rejected(name: str, function) -> None:
        try:
            function()
        except (ValueError, FileExistsError, subprocess.CalledProcessError):
            passed(name)
        else:
            raise RuntimeError("Guard unexpectedly accepted: " + name)

    with tempfile.TemporaryDirectory(
        prefix="hybrid-packaging-checks-", dir=source.parent
    ) as temporary:
        temporary = Path(temporary)
        real = replay.inspect_trial(trial_path, freeze)
        audit = replay.audit_trial(real, source, memos, temporary / "real-rescore", "node")
        if support.digest(temporary / "real-rescore/measurement.json") != support.digest(
            trial_path / "results/measurement.json"
        ):
            raise RuntimeError("Actual hosted full rescore is not byte-identical")
        passed("actual archived trial rescored byte-identically without inference")

        def clone(name: str) -> Path:
            target = temporary / name
            target.mkdir()
            shutil.copyfile(trial_path / "source-receipts.json", target / "source-receipts.json")
            shutil.copytree(trial_path / "results", target / "results")
            return target

        def update(path: Path, value) -> None:
            path.write_text(json.dumps(value, indent=2) + "\n")

        incomplete = clone("incomplete")
        summary = support.read_json(incomplete / "results/measurement.json")
        summary["submittedQuestions"] = 1985
        update(incomplete / "results/measurement.json", summary)
        rejected("incomplete trial rejected", lambda: replay.inspect_trial(incomplete, freeze))

        model = clone("wrong-model")
        receipts = support.read_json(model / "source-receipts.json")
        receipts[0]["modelFiles"][0]["sha256"] = "0" * 64
        update(model / "source-receipts.json", receipts)
        rejected("changed model provenance rejected", lambda: replay.inspect_trial(model, freeze))

        timed = clone("timed-baseline")
        summary = support.read_json(timed / "results/measurement.json")
        summary["shardMeasurements"][0]["variants"]["baseline"]["indexSeconds"] = 0
        update(timed / "results/measurement.json", summary)
        rejected(
            "invented zero baseline cost rejected", lambda: replay.inspect_trial(timed, freeze)
        )

        for name, field, replacement in (
            ("gold", "relevantIds", ["D999:999"]),
            ("source", "retrievedIds", ["D999:999"]),
            ("category", "category", "changed-category"),
        ):
            changed = clone("changed-" + name)
            file = changed / "results/hybrid-questions.jsonl"
            lines = file.read_bytes().splitlines(keepends=True)
            row = json.loads(lines[0])
            row[field] = replacement
            lines[0] = (json.dumps(row, separators=(",", ":")) + "\n").encode()
            file.write_bytes(b"".join(lines))
            summary = support.read_json(changed / "results/measurement.json")
            summary["variants"]["hybrid"]["questionFileSha256"] = support.digest(file)
            for shard in summary["shardMeasurements"]:
                prefixes = tuple(f"conv{ci}_" for ci in shard["conversations"])
                content = b"".join(
                    line for line in lines if json.loads(line)["questionId"].startswith(prefixes)
                )
                shard["variants"]["hybrid"]["questionFileSha256"] = hashlib.sha256(
                    content
                ).hexdigest()
            update(changed / "results/measurement.json", summary)
            inspected = replay.inspect_trial(changed, freeze)
            rejected(
                "changed " + name + " rejected despite refreshed file hashes",
                lambda trial=inspected, label=name: replay.audit_trial(
                    trial, source, memos, temporary / ("audit-" + label), "node"
                ),
            )

        cli = [
            sys.executable,
            str(support.BUNDLE / "compare_repeats.py"),
            "--source",
            str(source),
            "--memos",
            str(memos),
        ]
        env = os.environ.copy()
        env.update(PYTHONOPTIMIZE="1", PYTHONDONTWRITEBYTECODE="1")
        for name, inputs, expected_error in (
            (
                "fewer than three trials",
                [trial_path, trial_path],
                "Supply every requested complete trial",
            ),
            ("repeated input paths", [trial_path] * 3, "Repeated or overlapping input directories"),
            (
                "copied execution identities",
                [clone("duplicate-1"), clone("duplicate-2"), clone("duplicate-3")],
                "same execution was supplied more than once",
            ),
        ):
            output = temporary / (name.replace(" ", "-") + "-output")
            result = subprocess.run(
                [*cli, "--output", str(output), *map(str, inputs)],
                env=env,
                capture_output=True,
                text=True,
            )
            if result.returncode == 0 or output.exists() or expected_error not in result.stderr:
                raise RuntimeError("CLI guard failed before output creation: " + name)
            passed(name + " rejected under PYTHONOPTIMIZE=1")

        # Exercise bootstrap's serial receipt shape using archived rows. These
        # temporary fixtures are not model executions or additional trials.
        serial_paths = []
        for number in range(1, 4):
            directory = clone(f"serial-shape-{number}")
            serial = copy.deepcopy(real["shards"][0])
            serial.update(
                conversations=list(range(10)), submittedQuestions=1986, fullCorpusComplete=True
            )
            serial["hardware"]["cpu"] = "serial receipt shape fixture; no inference"
            serial["paired"] = {
                key: real["summary"]["paired"][key]
                for key in ("hitImproved", "hitLost", "allImproved", "allLost")
            }
            for variant in ("baseline", "hybrid"):
                serial["variants"][variant].update(
                    copy.deepcopy(real["summary"]["variants"][variant])
                )
                serial["variants"][variant]["orderedRanksSha256"] = audit["rankHashes"][variant]
                if variant == "hybrid":
                    for key in ("seconds", "modelsSeconds", "indexSeconds"):
                        serial["variants"][variant][key] = sum(
                            shard["variants"][variant][key] for shard in real["shards"]
                        )
            update(directory / "results/measurement.json", serial)
            local = copy.deepcopy(real["receipts"][0])
            local.pop("workflowSha256", None)
            local.update(
                executionKind="local_reproduction",
                runId="local-shape-fixture",
                runAttempt="1",
                trial=number,
                shard="all",
                conversations=list(range(10)),
                totalShardsInThisSingleTrial=1,
                sourceCommit=support.SOURCE_COMMIT,
                orchestratorSha256=support.digest(support.BUNDLE / "bootstrap.py"),
            )
            update(directory / "source-receipts.json", [local])
            serial_paths.append(directory)
        serial_output = temporary / "serial-shape-verification"
        serial_run = subprocess.run(
            [*cli, "--output", str(serial_output), *map(str, serial_paths)],
            env=env,
            capture_output=True,
            text=True,
        )
        if serial_run.returncode:
            raise RuntimeError("Serial local receipt shape rejected: " + serial_run.stderr)
        serial_report = support.read_json(serial_output / "three-trial-verification.json")
        if serial_report["runs"] != 3 or serial_report["cost"]["baselineLatency"] is not None:
            raise RuntimeError("Incorrect serial local receipt summary")
        passed(
            "three serial local receipt shapes accepted with one shared runId and distinct trial IDs; archived-row fixture only"
        )

        alias = temporary / "input-alias"
        alias.symlink_to(source, target_is_directory=True)
        rejected(
            "symlinked output/input alias rejected",
            lambda: support.destination(alias / "new-results", (source,)),
        )
        rejected(
            "reference artifact write rejected",
            lambda: support.destination(support.BUNDLE / "new-reference-output"),
        )
        outside = temporary / "outside"
        outside.mkdir()
        work = temporary / "work"
        work.mkdir()
        (work / "model-cache").symlink_to(outside, target_is_directory=True)
        rejected(
            "managed cache symlink rejected before writes",
            lambda: support.managed_directory(work, "model-cache/embedding/onnx"),
        )
        if any(outside.iterdir()):
            raise RuntimeError("Managed symlink guard wrote outside work")

        interpreter = temporary / "Python With Spaces"
        interpreter.symlink_to(Path(sys.executable).absolute())
        wrapper = temporary / "reproduce via symlink.sh"
        wrapper.symlink_to(support.BUNDLE / "reproduce.sh")
        env["PYTHON312"] = str(interpreter)
        help_run = subprocess.run(
            ["bash", str(wrapper), "--help"], env=env, capture_output=True, text=True
        )
        if help_run.returncode or "--verify-only" not in help_run.stdout:
            raise RuntimeError("Interpreter-space/symlink invocation failed: " + help_run.stderr)
        passed("wrapper works through symlink with spaced interpreter path")

        # A numerical aggregation fixture, explicitly not a new quality trial.
        fixtures = [copy.deepcopy(audit) for _ in range(3)]
        for index, item in enumerate(fixtures):
            item["measurement"]["variants"]["baseline"]["at10"]["hitRate"] = [0.5, 0.6, 0.7][index]
            item["measurement"]["variants"]["hybrid"]["at10"]["hitRate"] = [0.7, 0.8, 0.9][index]
            item["rankHashes"]["baseline"] = "fixture-" + str(index)
        summary = replay.summarize(fixtures)
        values = summary["variants"]["hybrid"]["metrics"]["hit_at_k"]
        if not (
            math.isclose(values["mean"], 0.8)
            and math.isclose(values["sampleStdDev"], 0.1)
            and summary["variants"]["baseline"]["rankingsVary"]
        ):
            raise RuntimeError("Baseline variation/all-trial sample statistics fixture failed")
        passed("all-trial means and sample stddev allow varying baseline rankings; fixture only")
    receipt = {
        "status": "packaging checks passed",
        "freshInference": False,
        "realArchivedTrial": str(trial_path),
        "freezeSha256": support.FREEZE_SHA256,
        "checkScriptSha256": support.digest(Path(__file__)),
        "checks": checks,
        "checkCount": len(checks),
        "note": "One real archived full trial was rescored. Corruption, serial-receipt shape and numerical fixtures are not benchmark trials.",
    }
    support.write_json(args.output, receipt)
    print(json.dumps({"passed": len(checks), "freshInference": False}, indent=2))


if __name__ == "__main__":
    main()
