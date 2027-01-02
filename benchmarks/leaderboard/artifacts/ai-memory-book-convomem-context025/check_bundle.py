"""Check lossless reconstruction and bootstrap write/runtime contracts without queries."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys

from evidence import PACKAGE, INDEX_SHA256, digest, load_index, require


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repository", type=Path, required=True)
    parser.add_argument("--controls", type=Path, required=True)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--harness", type=Path, required=True)
    parser.add_argument("--runtime-python", required=True)
    parser.add_argument("--input-cache", type=Path, required=True)
    parser.add_argument("--model-root", type=Path, required=True)
    parser.add_argument("--preflight-receipt", type=Path, required=True)
    args = parser.parse_args()
    controls = args.controls.absolute()
    require(not controls.exists(), "Use a fresh contract directory")
    controls.mkdir()
    checks = []
    env = os.environ.copy()
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["PYTHON312"] = sys.executable
    index = load_index()

    def record(name: str, details=None) -> None:
        checks.append({"name": name, "passed": True, "details": details})

    def command(argv: list[str], *, success: bool, reason: str = ""):
        result = subprocess.run(
            argv, cwd=controls, env=env, text=True, capture_output=True
        )
        require(
            (result.returncode == 0) == success,
            "Unexpected command exit: "
            + " ".join(argv)
            + "\n"
            + result.stdout
            + result.stderr,
        )
        require(
            not reason or reason in result.stderr,
            "Failure did not match expected contract: " + result.stderr,
        )
        return result

    # Independently read each original Git blob, not the packer's current files.
    for entry in index["files"]:
        raw = subprocess.check_output(
            [
                "git",
                "-C",
                str(args.repository),
                "show",
                entry["source_commit"] + ":" + entry["path"],
            ]
        )
        require(
            len(raw) == entry["bytes"]
            and hashlib.sha256(raw).hexdigest() == entry["sha256"],
            "Indexed evidence differs from immutable Git",
        )
        require(
            hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest()
            == entry["git_blob"],
            "Original Git blob identity differs",
        )
    record("every_indexed_byte_matches_its_immutable_git_blob", index["file_count"])
    result = command(
        [sys.executable, "-O", "-B", str(PACKAGE / "evidence.py"), "--verify-only"],
        success=True,
    )
    record("optimized_python_verifies_complete_evidence", json.loads(result.stdout))
    restored = controls / "restored"
    command(
        [
            sys.executable,
            "-O",
            "-B",
            str(PACKAGE / "evidence.py"),
            "--destination",
            str(restored),
        ],
        success=True,
    )
    for entry in index["files"]:
        path = restored / entry["path"]
        require(
            path.stat().st_size == entry["bytes"] and digest(path) == entry["sha256"],
            "Restored bytes differ",
        )
        require(
            stat.S_IMODE(path.stat().st_mode) == (int(entry["mode"], 8) & 0o777),
            "Restored Git mode differs",
        )
    actual = {
        str(path.relative_to(restored))
        for path in restored.rglob("*")
        if path.is_file() and path.name != ".restore-receipt.json"
    }
    require(
        actual == {entry["path"] for entry in index["files"]},
        "Restoration added or omitted files",
    )
    record("complete_restoration_has_exact_population_hashes_and_modes", len(actual))
    receipt_before = digest(restored / ".restore-receipt.json")
    command(
        [
            sys.executable,
            "-O",
            "-B",
            str(PACKAGE / "evidence.py"),
            "--destination",
            str(restored),
        ],
        success=False,
        reason="Destination must be fresh",
    )
    require(
        digest(restored / ".restore-receipt.json") == receipt_before,
        "Existing restoration was modified",
    )
    record("existing_restoration_is_never_overwritten")
    command(
        [
            sys.executable,
            "-O",
            "-B",
            str(PACKAGE / "evidence.py"),
            "--destination",
            str(PACKAGE / "forbidden-restoration"),
        ],
        success=False,
        reason="Destination overlaps",
    )
    require(
        not (PACKAGE / "forbidden-restoration").exists(),
        "Restorer wrote under original artifacts",
    )
    record("restoration_rejects_original_artifacts")

    damaged = controls / "damaged-repository/benchmarks/leaderboard/artifacts" / PACKAGE.name
    shutil.copytree(PACKAGE, damaged)
    payload = damaged / "evidence.tar.gz"
    data = bytearray(payload.read_bytes())
    data[len(data) // 2] ^= 1
    payload.write_bytes(data)
    rejected = controls / "corrupt-restoration"
    command(
        [
            sys.executable,
            "-O",
            "-B",
            str(damaged / "evidence.py"),
            "--destination",
            str(rejected),
        ],
        success=False,
        reason="Evidence archive changed",
    )
    require(not rejected.exists(), "Corrupt evidence created a destination")
    record("corrupt_payload_fails_before_any_restoration")

    launcher = PACKAGE / "reproduce.sh"
    require(
        stat.S_IMODE(launcher.stat().st_mode) == 0o755,
        "Public launcher lost executable mode",
    )
    command(["bash", "-n", str(launcher)], success=True)
    command([str(launcher), "--help"], success=True)
    alias = controls / "launcher-link"
    alias.symlink_to(launcher)
    command([str(alias), "--help"], success=True)
    record("executable_and_symlink_launchers_resolve_the_same_bundle")

    prepared = [
        str(launcher),
        "--prepared",
        "--source",
        str(args.source),
        "--harness",
        str(args.harness),
        "--python",
        args.runtime_python,
        "--input-cache",
        str(args.input_cache),
        "--model-root",
        str(args.model_root),
        "--verify-only",
    ]
    artifact_alias = controls / "artifact-alias"
    artifact_alias.symlink_to(PACKAGE.parent, target_is_directory=True)
    rejected_paths = [
        (
            "direct_original_artifact_output",
            ["--output", str(PACKAGE / "forbidden-output")],
            "Replay output overlaps",
            PACKAGE / "forbidden-output",
        ),
        (
            "symlink_original_artifact_output",
            ["--output", str(artifact_alias / "forbidden-output")],
            "Replay output overlaps",
            PACKAGE.parent / "forbidden-output",
        ),
        (
            "relative_original_artifact_output",
            [
                "--output",
                os.path.relpath(PACKAGE / "forbidden-relative-output", controls),
            ],
            "Replay output overlaps",
            PACKAGE / "forbidden-relative-output",
        ),
        (
            "input_cache_output",
            ["--output", str(args.input_cache / "forbidden-output")],
            "Replay output overlaps",
            args.input_cache / "forbidden-output",
        ),
        (
            "model_cache_output",
            ["--output", str(args.model_root / "forbidden-output")],
            "Replay output overlaps",
            args.model_root / "forbidden-output",
        ),
        (
            "prepared_runtime_output",
            [
                "--output",
                str(
                    Path(args.runtime_python).absolute().parent.parent
                    / "forbidden-output"
                ),
            ],
            "Replay output overlaps",
            Path(args.runtime_python).absolute().parent.parent / "forbidden-output",
        ),
    ]
    for name, extra, reason, target in rejected_paths:
        work = controls / (name + "-work")
        command(
            [*prepared, "--work-dir", str(work), *extra], success=False, reason=reason
        )
        require(
            not work.exists() and not target.exists(),
            "Rejected write created work or output",
        )
        record(name + "_rejects_before_preparation")
    forbidden_work = PACKAGE / "forbidden-work"
    command(
        [*prepared, "--work-dir", str(forbidden_work)],
        success=False,
        reason="Destination overlaps",
    )
    require(not forbidden_work.exists(), "Original artifact work path was created")
    record("original_artifact_workspace_rejects_before_preparation")
    old_work = controls / "existing-work"
    old_work.mkdir()
    (old_work / "sentinel").write_text("preserve")
    command(
        [*prepared, "--work-dir", str(old_work)],
        success=False,
        reason="Destination must be fresh",
    )
    require((old_work / "sentinel").read_text() == "preserve", "Existing work changed")
    record("existing_preparation_workspace_is_never_overwritten")

    wrong_cache = controls / "mismatched-inputs"
    wrong_cache.mkdir()
    (wrong_cache / "source-manifest.json").write_text("{}\n")
    changed_inputs = list(prepared)
    changed_inputs[changed_inputs.index("--input-cache") + 1] = str(wrong_cache)
    wrong_work = controls / "wrong-input-work"
    wrong_output = controls / "wrong-input-output"
    command(
        [*changed_inputs, "--work-dir", str(wrong_work), "--output", str(wrong_output)],
        success=False,
        reason="Input manifest differs",
    )
    require(
        not wrong_output.exists()
        and (wrong_cache / "source-manifest.json").read_text() == "{}\n",
        "Mismatched input was repaired or produced output",
    )
    record("mismatched_input_cache_is_rejected_read_only_before_queries")

    wrong_models = controls / "mismatched-models"
    (wrong_models / "reranker").mkdir(parents=True)
    (wrong_models / "reranker/manifest.json").write_text("{}\n")
    changed_models = list(prepared)
    changed_models[changed_models.index("--model-root") + 1] = str(wrong_models)
    wrong_work = controls / "wrong-model-work"
    wrong_output = controls / "wrong-model-output"
    command(
        [*changed_models, "--work-dir", str(wrong_work), "--output", str(wrong_output)],
        success=False,
        reason="Reranker manifest differs",
    )
    require(
        not wrong_output.exists()
        and (wrong_models / "reranker/manifest.json").read_text() == "{}\n",
        "Mismatched model cache was repaired or produced output",
    )
    record("mismatched_model_cache_is_rejected_read_only_before_queries")

    receipt = json.loads(args.preflight_receipt.read_bytes())
    require(
        receipt["status"] == "PREPARED_WITH_ZERO_MODEL_CALLS"
        and receipt["runtime"]["status"] == "PASS_WITH_ZERO_MODEL_CALLS",
        "Real prepared preflight is missing",
    )
    require(
        receipt["runtime"]["parentSourceFilesVerified"] == 63
        and receipt["freshInference"] is False,
        "Prepared source verification is incomplete",
    )
    require(
        receipt["python"] == str(Path(args.runtime_python).absolute()),
        "Prepared virtual-environment executable changed",
    )
    require(
        not Path(receipt["output"]).exists(),
        "Preflight unexpectedly created query output",
    )
    record(
        "real_prepared_source_model_and_rebuilt_runtime_preflight_with_zero_queries",
        {
            "receipt_sha256": digest(args.preflight_receipt),
            "source_files": 63,
            "native_binary_sha256": receipt["runtime"]["actualRuntime"][
                "nativeBinarySha256"
            ],
            "runtime_differences": receipt["runtime"]["runtimeDifferencesFromParent"],
        },
    )
    final = {
        "status": "PASS",
        "checks": checks,
        "checks_passed": len(checks),
        "index_sha256": INDEX_SHA256,
        "original_files": index["file_count"],
        "fresh_inference": False,
        "model_queries": 0,
    }
    write_path = controls / "contract-verification.json"
    write_path.write_text(json.dumps(final, indent=2) + "\n")
    print(
        json.dumps(
            {
                "status": "PASS",
                "checks_passed": len(checks),
                "receipt": str(write_path),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
