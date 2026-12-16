"""Check real Git checkouts under two umasks, without model inference."""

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

from evidence import PACKAGE, digest, load_index, require

BASELINE_COMMIT = "a59516cc07e0630aec60be16b74ee18ec0d6b0c6"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repository", type=Path, required=True)
    parser.add_argument("--controls", type=Path, required=True)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--harness", type=Path, required=True)
    parser.add_argument("--runtime-python", required=True)
    parser.add_argument("--input-cache", type=Path, required=True)
    parser.add_argument("--model-root", type=Path, required=True)
    args = parser.parse_args()
    controls = args.controls.absolute()
    require(not controls.exists(), "Use a fresh control directory")
    controls.mkdir()
    env = os.environ.copy()
    env.update(PYTHONDONTWRITEBYTECODE="1", PYTHON312=sys.executable)

    def command(argv, mask=0o022, success=True, reason=""):
        result = subprocess.run(
            [str(value) for value in argv], cwd=controls, env=env,
            umask=mask, text=True, capture_output=True,
        )
        require((result.returncode == 0) == success, result.stdout + result.stderr)
        require(not reason or reason in result.stderr, result.stderr)
        return result.stdout.strip()

    # Use immutable Git objects, overlaying the three packaging helpers.
    # The snapshot commit remains local and is never pushed.
    prefix = Path("benchmarks/leaderboard/artifacts") / PACKAGE.name
    snapshot = controls / "snapshot"
    base = command(["git", "-C", args.repository, "rev-parse", "HEAD"])
    command(["git", "clone", "--shared", "--no-checkout", args.repository, snapshot])
    command(["git", "-C", snapshot, "sparse-checkout", "set", "--no-cone", "/" + str(prefix) + "/"])
    command(["git", "-C", snapshot, "checkout", "--detach", base])
    baseline_verifier = subprocess.check_output([
        "git", "-C", str(args.repository), "show",
        BASELINE_COMMIT + ":" + str(prefix / "evidence.py"),
    ])
    helpers = ("evidence.py", "bootstrap.py", "pack.py")
    for name in helpers:
        shutil.copyfile(PACKAGE / name, snapshot / prefix / name)
    command(["git", "-C", snapshot, "add", *[str(prefix / name) for name in helpers]])
    tree = command(["git", "-C", snapshot, "write-tree"])
    commit = command([
        "git", "-C", snapshot, "-c", "user.name=Packaging validation",
        "-c", "user.email=packaging-validation@example.invalid", "commit-tree",
        tree, "-p", base, "-m", "Local verifier snapshot for checkout mode controls",
    ])
    command(["git", "-C", snapshot, "update-ref", "refs/heads/checkout-mode-validation", commit])
    index = load_index()
    readable = [entry for entry in index["files"] if entry["storage"] == "readable"]
    observations = []
    for mask in (0o002, 0o077):
        label = f"{mask:04o}"
        checkout = controls / ("checkout-" + label)
        command(["git", "clone", "--shared", "--no-checkout", "--branch", "checkout-mode-validation", snapshot, checkout], mask)
        command(["git", "-C", checkout, "sparse-checkout", "set", "--no-cone", "/" + str(prefix) + "/"], mask)
        command(["git", "-C", checkout, "checkout", "--force", "checkout-mode-validation"], mask)
        require(not command(["git", "-C", checkout, "status", "--porcelain"]), "Fixture is not a clean checkout")
        package = checkout / prefix
        for entry in readable:
            path = package / entry["stored_at"]
            expected = (0o777 if entry["mode"] == "100755" else 0o666) & ~mask
            require(stat.S_IMODE(path.stat().st_mode) == expected, "Checkout did not apply the requested umask")
            require(digest(path) == entry["sha256"], "Checkout changed evidence bytes")
        verifier = [sys.executable, "-O", "-B", package / "evidence.py"]
        current_verifier = (package / "evidence.py").read_bytes()
        try:
            (package / "evidence.py").write_bytes(baseline_verifier)
            command([*verifier, "--verify-only"], mask, False, "Readable source mode changed")
        finally:
            (package / "evidence.py").write_bytes(current_verifier)
        command([*verifier, "--verify-only"], mask)
        restored = controls / ("restored-" + label)
        command([*verifier, "--destination", restored], mask)
        for entry in index["files"]:
            path = restored / entry["path"]
            require(path.stat().st_size == entry["bytes"] and digest(path) == entry["sha256"], "Restored bytes changed")
            require(stat.S_IMODE(path.stat().st_mode) == (int(entry["mode"], 8) & 0o777), "Restored exact mode changed")
        work = controls / ("prepared-" + label)
        output = controls / ("queries-" + label)
        command([
            package / "reproduce.sh", "--prepared", "--verify-only",
            "--source", args.source, "--harness", args.harness,
            "--python", args.runtime_python, "--input-cache", args.input_cache,
            "--model-root", args.model_root, "--work-dir", work, "--output", output,
        ], mask)
        preflight_path = work / "bootstrap-preflight.json"
        preflight = json.loads(preflight_path.read_bytes())
        require(preflight["status"] == "PREPARED_WITH_ZERO_MODEL_CALLS" and preflight["freshInference"] is False, "Prepared mode did not stop before inference")
        require(preflight["runtime"]["status"] == "PASS_WITH_ZERO_MODEL_CALLS" and preflight["runtime"]["parentSourceFilesVerified"] == 63, "Prepared source/runtime checks failed")
        require(not output.exists(), "Preflight created query output")
        changed = package / readable[0]["stored_at"]
        original_mode = stat.S_IMODE(changed.stat().st_mode)
        changed.chmod(original_mode ^ stat.S_IXUSR)
        rejected = controls / ("wrong-executable-" + label)
        command([*verifier, "--destination", rejected], mask, False, "Readable source Git mode changed")
        require(not rejected.exists(), "Executable-bit mismatch created output")
        changed.chmod(original_mode)
        require(not command(["git", "-C", checkout, "status", "--porcelain"]), "Validation modified checkout bytes or Git modes")
        observations.append({
            "umask": label, "clean_git_checkout": True,
            "previous_verifier_failure_reproduced": True,
            "readable_files_verified": len(readable),
            "restored_files_with_exact_bytes_and_modes": index["file_count"],
            "prepared_preflight_sha256": digest(preflight_path),
            "prepared_source_files_verified": 63,
            "executable_bit_mismatch_rejected_before_writes": True,
            "model_queries": 0,
        })
    receipt = {
        "status": "PASS", "base_commit": base, "local_snapshot_tree": tree,
        "regression_baseline_commit": BASELINE_COMMIT,
        "helper_sha256": {name: digest(PACKAGE / name) for name in helpers},
        "previous_verifier_sha256": hashlib.sha256(baseline_verifier).hexdigest(),
        "inventory_summary_sha256": digest(PACKAGE / "evidence-index.json"),
        "model_queries": 0, "checks": observations,
        "scope": "Actual sparse Git checkouts of immutable base plus three current packaging helpers; readable sources use Git executable-bit semantics, archive/restored modes remain exact.",
    }
    path = controls / "checkout-mode-verification.json"
    path.write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps({"status": "PASS", "receipt": str(path)}))


if __name__ == "__main__":
    main()
