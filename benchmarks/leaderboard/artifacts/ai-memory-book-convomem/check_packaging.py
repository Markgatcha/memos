"""Exercise portable binding and input/output guards without model inference."""

from __future__ import annotations

import argparse
import copy
import json
import shutil
import subprocess
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path

from audit_archived import compare_derived
from convomem_support import (
    BUNDLE,
    FREEZES,
    REPORT,
    destination,
    digest,
    execution_freeze,
    make_mirror,
    original_freezes,
    require,
    scientific_projection,
    support,
    verify_source,
)


def main() -> None:
    """Check concrete portability failures against the complete archived fixtures."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--cache", required=True, type=Path)
    parser.add_argument("--preflight", required=True, type=Path)
    parser.add_argument("--report", required=True, type=Path)
    args = parser.parse_args()
    source, cache = args.source.resolve(), args.cache.resolve()
    report = destination(args.report, (source, cache, args.preflight.resolve()))
    freezes = original_freezes()
    verify_source(source, freezes)
    runtime = support.read_json(args.preflight)["runtime"]
    report.parent.mkdir(parents=True, exist_ok=True)
    checks = []

    def passed(name: str) -> None:
        checks.append({"name": name, "passed": True})

    def rejected(name: str, action) -> None:
        try:
            action()
        except (ValueError, FileExistsError):
            passed(name)
        else:
            raise RuntimeError("Guard accepted invalid input: " + name)

    def rejected_cli(name: str, command: list[str], expected: str | None = None) -> None:
        result = subprocess.run(
            [sys.executable, "-O", *command],
            text=True,
            capture_output=True,
            env=support.clean_environment(),
            check=False,
        )
        require(result.returncode != 0, "CLI accepted invalid input: " + name)
        require(expected is None or expected in result.stderr, "Unexpected rejection: " + name)
        passed(name)

    with tempfile.TemporaryDirectory(prefix="convomem-portable-guards-", dir=report.parent) as tmp:
        temporary = Path(tmp)
        prepared = [
            str(BUNDLE / "bootstrap.py"),
            "--prepared",
            "--route",
            "native",
            "--source",
            str(source),
            "--memos",
            str(source),
            "--input-cache",
            str(cache),
            "--verify-only",
        ]
        for label, parent in (("source", source), ("input cache", cache)):
            work = parent / ("must-not-create-" + temporary.name)
            rejected_cli(
                "prepared work inside read-only " + label,
                prepared + ["--work-dir", str(work), "--output", str(temporary / label)],
                "Work directory must not be inside a read-only",
            )
            require(not work.exists(), "Rejected work path was created")
        work = temporary / "output-alias-work"
        rejected_cli(
            "prepared output inside input cache",
            prepared
            + [
                "--work-dir",
                str(work),
                "--output",
                str(cache / ("must-not-create-" + temporary.name)),
            ],
            "Destination aliases an input, source or runtime",
        )
        require(not work.exists(), "Output rejection created a runtime marker")
        link = temporary / "symlink-work"
        link.symlink_to(cache, target_is_directory=True)
        rejected("symlink work path", lambda: destination(link, fresh=False))
        owned = temporary / "owned"
        owned.mkdir()
        (owned / "temporary").symlink_to(cache, target_is_directory=True)
        rejected("managed temporary symlink", lambda: support.managed_directory(owned, "temporary"))

        for variant in ("native", "hybrid"):
            fixture = copy.deepcopy(runtime)
            fixture["nativeBinarySha256"] = "f" * 64
            local = execution_freeze(freezes[variant], variant, fixture)
            require(
                scientific_projection(local, variant)
                == scientific_projection(freezes[variant], variant),
                "Local binding changed scientific fields",
            )
            require(
                local["runtime"]["nativeBinarySha256"]
                != freezes[variant]["runtime"]["nativeBinarySha256"]
                and local["portableExecution"]["originalFreezeSha256"] == FREEZES[variant],
                "New binary fixture was not explicitly separated",
            )
            mirror = make_mirror(
                source, temporary / (variant + "-mirror"), freezes[variant], variant, local
            )
            if variant == "hybrid":
                require(
                    digest(mirror.parent / "freeze.json") == FREEZES["native"],
                    "Hybrid local mirror replaced original native reference",
                )
            require(
                support.read_json(mirror / "freeze.json") == local,
                "Execution mirror lost its explicit local binding",
            )
            passed(variant + " distinct binary fixture preserves all scientific fields")
            mutation = copy.deepcopy(local)
            mutation["coreCommit"] = "0" * 40
            rejected(
                variant + " scientific pin mutation",
                lambda variant=variant, mutation=mutation: make_mirror(
                    source,
                    temporary / (variant + "-mutated"),
                    freezes[variant],
                    variant,
                    mutation,
                ),
            )
        unlabeled = copy.deepcopy(freezes["native"])
        unlabeled["runtime"]["nativeBinarySha256"] = "f" * 64
        rejected(
            "unlabeled local binary substitution",
            lambda: make_mirror(
                source, temporary / "unlabeled", freezes["native"], "native", unlabeled
            ),
        )
        wrong_runtime = copy.deepcopy(runtime)
        wrong_runtime["packages"]["onnxruntime"] = "0.0.0"
        rejected(
            "wrong numerical runtime",
            lambda: execution_freeze(freezes["hybrid"], "hybrid", wrong_runtime),
        )

        auditor = [
            str(BUNDLE / "audit_archived.py"),
            "--source",
            str(source),
            "--cache",
            str(cache),
        ]
        incomplete = temporary / "incomplete"
        (incomplete / "native/trial-1").mkdir(parents=True)
        rejected_cli(
            "partial native population",
            auditor
            + [
                "--archived",
                str(incomplete),
                "--variant",
                "native",
                "--output",
                str(temporary / "partial-native"),
            ],
            "Native protocol requires three complete trials",
        )
        for number in (1, 2):
            (incomplete / f"hybrid/trial-{number}").mkdir(parents=True)
        rejected_cli(
            "partial hybrid population",
            auditor
            + [
                "--archived",
                str(incomplete),
                "--variant",
                "hybrid",
                "--output",
                str(temporary / "partial-hybrid"),
            ],
            "one-or-three complete attempts",
        )
        altered = temporary / "altered"
        shutil.copytree(BUNDLE / "archived/native", altered / "native")
        completion_path = altered / "native/trial-1/completion.json"
        completion = support.read_json(completion_path)
        completion["freezeSha256"] = "0" * 64
        completion_path.write_text(json.dumps(completion))
        rejected_cli(
            "archived receipt rebound to a local freeze",
            auditor
            + [
                "--archived",
                str(altered),
                "--variant",
                "native",
                "--output",
                str(temporary / "rebound"),
            ],
            "Archived receipt was rebound",
        )
        single = temporary / "single-passed-hybrid"
        shutil.copytree(BUNDLE / "archived/hybrid/trial-1", single / "hybrid/trial-1")
        rejected_cli(
            "passed hybrid first trial cannot omit required repeats",
            auditor
            + [
                "--archived",
                str(single),
                "--variant",
                "hybrid",
                "--output",
                str(temporary / "omitted-repeats"),
            ],
        )
        rejected(
            "official score content change",
            lambda: compare_derived({"score": 0.5}, {"score": 0.6}),
        )
        for variant, expected in FREEZES.items():
            require(
                digest(BUNDLE / "freezes" / f"{variant}-original.json") == expected,
                "A test changed an original freeze",
            )
        passed("original freezes unchanged after every control")
    payload = {
        "status": "PASS",
        "checkedAtUTC": datetime.now(UTC).isoformat(),
        "freshInference": False,
        "fixtureNote": "Only local binding controls use synthetic binary hashes. They execute zero queries and make no benchmark-quality claims.",
        "sourceReport": str(REPORT),
        "checks": checks,
        "passed": len(checks),
    }
    support.write_json(report, payload)
    print(json.dumps({"passed": len(checks), "freshInference": False}, indent=2))


if __name__ == "__main__":
    main()
