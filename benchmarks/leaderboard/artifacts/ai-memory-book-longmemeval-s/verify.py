"""Verify frozen retrieval, archived original harness, and current packaging."""
import sys
sys.dont_write_bytecode = True
import argparse
from pathlib import Path
import platform
import sqlite3
import json

from artifact_io import ROOT, load_json, require, require_new, sha256, write_json


def verify_harness(root=ROOT):
    freeze = load_json(root / "freeze.json")
    packaging = load_json(root / "packaging-provenance.json")
    require(sha256(root / "freeze.json") == packaging["originalFreezeSha256"], "Original freeze changed")
    immutable = packaging["immutableRetrievalSha256"]
    require(set(immutable) == {"session_retrieval.py", "bench-metrics.ts"}, "Invalid immutable source manifest")
    for name, expected in immutable.items():
        require(expected == freeze["codeSha256"][name], f"Original source hash changed: {name}")
        require(sha256(root / name) == expected, f"Frozen retrieval/scorer changed: {name}")
    historical = packaging["historicalHarness"]
    require(set(historical) == {"run.py", "score.mjs"}, "Invalid original harness manifest")
    for name, item in historical.items():
        require(item["sha256"] == freeze["codeSha256"][name], f"Original harness hash changed: {name}")
        require(sha256(root / item["path"]) == item["sha256"], f"Archived original harness changed: {name}")
    required = {"artifact_io.py", "artifact_io.mjs", "verify.py", "download.py", "run.py", "score.mjs",
                "summarize.mjs", "check_replay.py", "replay.sh", "reproduce.sh"}
    require(set(packaging["currentPackagingSha256"]) == required, "Incomplete packaging source manifest")
    for name, expected in {**packaging["currentPackagingSha256"], **packaging["referenceMetadataSha256"], **packaging["historicalResultsSha256"]}.items():
        require(sha256(root / name) == expected, f"Packaging/reference metadata changed: {name}")
    return freeze, packaging


def verify_sources(root=ROOT):
    freeze, _ = verify_harness(root)
    import memory_book
    from memory_book._text_backend import NATIVE
    source = Path(memory_book.__file__).parent
    environment = load_json(root / "source-hashes.json")
    checked = 0
    for name, expected in environment["sourceFileSha256"].items():
        if Path(name).suffix not in {".py", ".h", ".c"}:
            continue
        require(sha256(source / name) == expected, f"Installed portable core source changed: {name}")
        checked += 1
    require(checked == 32, f"Expected 32 portable core sources, found {checked}")
    require(NATIVE is not None, "Native backend required")
    return {"verifiedPortableCoreSourceFiles": checked, "nativeModule": str(NATIVE.__file__),
            "pythonVersion": sys.version, "sqliteVersion": sqlite3.sqlite_version,
            "platform": platform.platform(), "frozenCandidate": freeze["candidateName"],
            "originalFreezeSha256": sha256(root / "freeze.json"),
            "packagingProvenanceSha256": sha256(root / "packaging-provenance.json")}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.output is not None:
        require_new(args.output)
    receipt = verify_sources()
    if args.output is not None:
        write_json(args.output, receipt)
    print(json.dumps(receipt))


if __name__ == "__main__":
    main()
