"""Verify portable frozen source and scorer before a clean replay."""
import hashlib
import json
from pathlib import Path
import platform
import sqlite3
import sys
import memory_book
from memory_book._text_backend import NATIVE

root = Path(__file__).resolve().parent
source = Path(memory_book.__file__).parent
freeze = json.loads((root / "freeze.json").read_text())
for name, expected in freeze["codeSha256"].items():
    assert hashlib.sha256((root / name).read_bytes()).hexdigest() == expected, name
environment = json.loads((root / "source-hashes.json").read_text())
checked = 0
for name, expected in environment["sourceFileSha256"].items():
    # Compiled binaries vary by platform/compiler; compare their source instead.
    if Path(name).suffix not in {".py", ".h", ".c"}:
        continue
    assert hashlib.sha256((source / name).read_bytes()).hexdigest() == expected, name
    checked += 1
assert NATIVE is not None, "Native backend required"
receipt = {"verifiedPortableCoreSourceFiles": checked,
           "nativeModule": str(NATIVE.__file__), "pythonVersion": sys.version,
           "sqliteVersion": sqlite3.sqlite_version, "platform": platform.platform(),
           "frozenCandidate": freeze["candidateName"]}
(root / "runtime-verification.json").write_text(json.dumps(receipt, indent=2) + "\n")
print(json.dumps(receipt))
