"""Check pinned full-index decoding, without restoration writes or model queries."""
from __future__ import annotations
import argparse
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifacts", type=Path, required=True)
    parser.add_argument("--work-dir", type=Path, required=True)
    args = parser.parse_args()
    artifacts = args.artifacts.resolve()
    work = args.work_dir.absolute()
    require(not work.exists() and not work.is_symlink(), "Use a fresh contract directory")
    require(not work.resolve().is_relative_to(artifacts), "Keep fixtures outside artifacts")
    work.mkdir()
    checks = []
    for bundle, loader_name, population in (
        ("ai-memory-book-evidence", "restore.py", 399),
        ("ai-memory-book-convomem-context025", "evidence.py", 160),
    ):
        source = artifacts / bundle
        spec = importlib.util.spec_from_file_location(bundle + "_index_test", source / loader_name)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        original_pin = module.INDEX_SHA256
        summary = json.loads((source / "evidence-index.json").read_bytes())
        base = work / bundle
        base.mkdir()
        for case, expected in (
            ("valid", None),
            ("summary_tamper", "Evidence index"),
            ("compressed_tamper", "Compressed inventory changed"),
            ("compressed_truncation", "Compressed inventory changed"),
            ("raw_size", "Raw inventory size differs"),
            ("raw_hash", "Raw inventory hash differs"),
            ("payload_path", "Unknown inventory payload path"),
        ):
            fixture = base / case
            fixture.mkdir()
            for name in ("evidence-index.json", "evidence-index.full.json.gz"):
                shutil.copyfile(source / name, fixture / name)
            module.PACKAGE = fixture
            module.INDEX_SHA256 = original_pin
            if case == "summary_tamper":
                with (fixture / "evidence-index.json").open("ab") as stream:
                    stream.write(b" ")
            elif case in ("compressed_tamper", "compressed_truncation"):
                path = fixture / "evidence-index.full.json.gz"
                raw = bytearray(path.read_bytes())
                if case == "compressed_tamper":
                    raw[len(raw) // 2] ^= 1
                else:
                    raw = raw[:-1]
                path.write_bytes(raw)
            elif case in ("raw_size", "raw_hash", "payload_path"):
                # Simulate a trusted producer error after outer-summary authentication.
                # Only this isolated module's in-memory pin is rebound; no published file is changed.
                changed = copy.deepcopy(summary)
                if case == "raw_size":
                    changed["inventory"]["raw_bytes"] -= 1
                elif case == "raw_hash":
                    changed["inventory"]["raw_sha256"] = "0" * 64
                else:
                    changed["inventory"]["path"] = "../outside.gz"
                raw = (json.dumps(changed, indent=2) + "\n").encode()
                (fixture / "evidence-index.json").write_bytes(raw)
                module.INDEX_SHA256 = hashlib.sha256(raw).hexdigest()
            before = set(fixture.iterdir())
            try:
                index = module.load_index()
            except (ValueError, OSError) as error:
                require(expected is not None and expected in str(error), "Unexpected index failure: " + str(error))
                message = str(error)
            else:
                require(expected is None and len(index["files"]) == population, "Invalid inventory accepted")
                message = "Complete original inventory decoded"
            require(set(fixture.iterdir()) == before, "Index decoder created output")
            checks.append({"bundle": bundle, "case": case, "passed": True, "observation": message})
    result = {"status": "PASS", "checks_passed": len(checks), "checks": checks,
              "restoration_outputs_created": 0, "model_queries": 0,
              "fault_fixture_scope": "Raw-size/hash/path producer faults rebind only an isolated in-memory summary pin; published sources and data are untouched."}
    out = work / "index-payload-verification.json"
    out.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({"status": "PASS", "checks_passed": len(checks), "report": str(out)}, indent=2))


if __name__ == "__main__":
    main()
