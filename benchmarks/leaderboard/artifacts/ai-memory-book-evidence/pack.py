#!/usr/bin/env python3
"""Rebuild the lossless compact artifact layout from the pinned original checkout."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import re
import shutil
import subprocess
import tarfile
from pathlib import Path

SOURCE_COMMIT = "6be63f38383aa838123ed2aa58f30be96070b1bc"
PREFIX = "benchmarks/leaderboard/artifacts/"
PACKAGE = Path(__file__).resolve().parent


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def canonical_gzip(data: bytes) -> bytes:
    """Keep the published JSON gzip header across Python OS-byte defaults."""
    payload = gzip.compress(data, compresslevel=9, mtime=0)
    require(payload[:9] == bytes.fromhex("1f8b08000000000002"), "Unexpected gzip header")
    # Published JSON payloads use OS=3; existing GzipFile tar archives retain OS=255.
    return payload[:9] + b"\x03" + payload[10:]


def duplicate_protocol_copy(path: Path) -> str | None:
    """Name the readable canonical file for exact repeated trial freeze copies."""
    if (
        path.parts[:2] == ("ai-memory-book-hybrid-dialogue", "trials")
        and path.name == "hybrid-freeze.json"
    ):
        return "ai-memory-book-hybrid-dialogue/hybrid-freeze.json"
    return None


def should_pack(path: Path) -> bool:
    """Keep code, docs, licenses, canonical protocols, and existing binary archives readable."""
    if duplicate_protocol_copy(path) is not None:
        return True
    parts = path.parts
    payload = path.suffix in {".json", ".jsonl", ".log", ".txt"}
    license_file = "licenses" in parts or path.name == "SHA256SUMS" or "LICENSE" in path.name
    source_copy = any(
        extension in path.suffixes
        for extension in (".py", ".js", ".mjs", ".cjs", ".ts", ".sh", ".bash", ".c", ".h", ".rs")
    )
    canonical_directory = any(part in ("models", "freezes", "protocols") for part in parts)
    canonical_name = any(
        word in path.name.lower()
        for word in (
            "freeze",
            "protocol",
            "manifest",
            "provenance",
            "source-hashes",
            "dataset",
            "receipt-path-map",
            "reproduction-pins",
            "package-files",
        )
    )
    return payload and not (license_file or source_copy or canonical_directory or canonical_name)


def wrapper(bundle: str, entrypoint: str = "reproduce.sh") -> str:
    entrypoint_flag = "" if entrypoint == "reproduce.sh" else " --entrypoint " + entrypoint
    python_fallback = "${PYTHON312:-python3}"
    if entrypoint == "replay.sh":
        python_fallback = "${LME_PYTHON:-" + python_fallback + "}"
    return f"""#!/usr/bin/env bash
# Restore exact original evidence externally, then run the unchanged original launcher.
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
AI_MEMORY_BOOK_PACK_PYTHON="${{AI_MEMORY_BOOK_RESTORE_PYTHON:-{python_fallback}}}"
AI_MEMORY_BOOK_PACK_SCRIPT="$("$AI_MEMORY_BOOK_PACK_PYTHON" -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve().parent.parent / "ai-memory-book-evidence" / "restore.py")' "${{BASH_SOURCE[0]}}")"
exec "$AI_MEMORY_BOOK_PACK_PYTHON" "$AI_MEMORY_BOOK_PACK_SCRIPT" --run {bundle}{entrypoint_flag} -- "$@"
"""


def build(source: Path, output: Path) -> dict:
    source = source.resolve()
    output = output.expanduser().absolute()
    require(not output.exists() and not output.is_symlink(), "Output must be new")
    require(
        not output.resolve().is_relative_to(source) and not source.is_relative_to(output.resolve()),
        "Output overlaps source",
    )
    current_repository = PACKAGE.parents[3]
    require(
        not output.resolve().is_relative_to(current_repository)
        and not current_repository.is_relative_to(output.resolve()),
        "Output overlaps the compact checkout",
    )
    head = subprocess.check_output(
        ["git", "-C", str(source), "rev-parse", "HEAD"], text=True
    ).strip()
    require(head == SOURCE_COMMIT, "Use the exact original evidence commit")
    listing = subprocess.check_output(
        ["git", "-C", str(source), "ls-tree", "-rz", "HEAD", "--", PREFIX]
    ).split(b"\0")
    original = {}
    for line in filter(None, listing):
        fields, full_path = line.decode().split("\t", 1)
        mode, kind, blob = fields.split()
        require(
            kind == "blob" and mode in ("100644", "100755"),
            "Only original regular files are supported",
        )
        name = full_path.removeprefix(PREFIX)
        path = source / full_path
        require(not path.is_symlink(), "Original file is a symlink")
        data = path.read_bytes()
        require(
            hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest() == blob,
            "Source differs from its committed Git blob: " + name,
        )
        original[name] = {
            "path": name,
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "mode": mode,
            "git_blob": blob,
            "data": data,
        }
    require(len(original) == 399, "Expected all 399 original artifacts")
    aliases = {
        name: canonical
        for name in original
        if (canonical := duplicate_protocol_copy(Path(name))) is not None
    }
    require(len(aliases) == 18, "Expected all 18 exact repeated freeze copies")
    for name, canonical in aliases.items():
        require(
            canonical in original
            and not should_pack(Path(canonical))
            and original[name]["data"] == original[canonical]["data"]
            and original[name]["mode"] == original[canonical]["mode"],
            "A repeated protocol differs from its readable canonical file: " + name,
        )
    output.mkdir(parents=True, exist_ok=False)
    common = output / "ai-memory-book-evidence"
    (common / "payloads").mkdir(parents=True)
    bundles = sorted({Path(name).parts[0] for name in original})
    index = {
        "format_version": 1,
        "source_commit": SOURCE_COMMIT,
        "description": "Every original artifact is retained or packed losslessly; scoring and original source bytes are unchanged.",
        "bundles": bundles,
        "file_count": len(original),
        "total_bytes": sum(row["bytes"] for row in original.values()),
        "archives": [],
        "files": [],
    }
    for bundle in bundles:
        selected = [
            row
            for name, row in original.items()
            if Path(name).parts[0] == bundle and should_pack(Path(name))
        ]
        archive_name = "ai-memory-book-evidence/payloads/" + bundle + ".tar.gz"
        archive_path = output / archive_name
        with (
            archive_path.open("xb") as raw,
            gzip.GzipFile(
                filename="", fileobj=raw, mode="wb", compresslevel=9, mtime=0
            ) as compressed,
            tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as archive,
        ):
            for row in selected:
                member = tarfile.TarInfo(row["path"])
                member.size = row["bytes"]
                member.mode = int(row["mode"], 8) & 0o777
                member.mtime = member.uid = member.gid = 0
                member.uname = member.gname = ""
                archive.addfile(member, io.BytesIO(row["data"]))
        data = archive_path.read_bytes()
        index["archives"].append(
            {
                "path": archive_name,
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
                "files": len(selected),
                "uncompressed_bytes": sum(row["bytes"] for row in selected),
            }
        )
    for name, original_row in original.items():
        row = {key: value for key, value in original_row.items() if key != "data"}
        path = Path(name)
        if should_pack(path):
            row.update(
                storage="packed",
                stored_at="ai-memory-book-evidence/payloads/" + path.parts[0] + ".tar.gz",
            )
        else:
            stored = path
            if len(path.parts) == 2 and path.name == "README.md":
                stored = path.with_name("README.original.md")
            elif len(path.parts) == 2 and path.name in ("reproduce.sh", "replay.sh"):
                stored = path.with_name(path.stem + ".original.sh")
            target = output / stored
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(original_row["data"])
            target.chmod(int(row["mode"], 8) & 0o777)
            row.update(storage="retained", stored_at=stored.as_posix())
        if name in aliases:
            row["identical_readable_copy"] = aliases[name]
        index["files"].append(row)
    # One record per line keeps the complete SHA inventory easy to review.
    fields = {key: value for key, value in index.items() if key != "files"}
    encoded = json.dumps(fields, indent=2)[:-2] + ',\n  "files": [\n'
    encoded += ",\n".join("    " + json.dumps(row, separators=(",", ":")) for row in index["files"])
    encoded += "\n  ]\n}\n"
    json.loads(encoded)
    raw_index = encoded.encode()
    inventory = canonical_gzip(raw_index)
    summary = dict(fields)
    summary.update(
        inventory_format="gzip-json-v1",
        inventory={
            "path": "evidence-index.full.json.gz",
            "bytes": len(inventory),
            "sha256": hashlib.sha256(inventory).hexdigest(),
            "raw_bytes": len(raw_index),
            "raw_sha256": hashlib.sha256(raw_index).hexdigest(),
        },
    )
    summary_bytes = (json.dumps(summary, indent=2) + "\n").encode()
    (common / "evidence-index.full.json.gz").write_bytes(inventory)
    (common / "evidence-index.json").write_bytes(summary_bytes)
    index_hash = hashlib.sha256(summary_bytes).hexdigest()
    for name in ("restore.py", "pack.py", "check_packaging.py", "check_index_payload.py", "README.md"):
        if (PACKAGE / name).exists():
            shutil.copyfile(PACKAGE / name, common / name)
    restore_path = common / "restore.py"
    code = restore_path.read_text()
    code, replacements = re.subn(
        r'INDEX_SHA256 = "[^"\n]+"', 'INDEX_SHA256 = "' + index_hash + '"', code
    )
    require(replacements == 1, "Could not bind the generated inventory to the readable loader")
    restore_path.write_text(code)
    for bundle in bundles:
        directory = output / bundle
        entrypoints = ["reproduce.sh"]
        if bundle == "ai-memory-book-longmemeval-s":
            entrypoints.append("replay.sh")
        for entrypoint in entrypoints:
            launcher = directory / entrypoint
            launcher.write_text(wrapper(bundle, entrypoint))
            launcher.chmod(int(original[bundle + "/" + entrypoint]["mode"], 8) & 0o777)
        first = (directory / "README.original.md").read_text().splitlines()[0]
        notice = """

## Lossless evidence packaging — 11 December 2026

The [original complete report and reproduction guide](README.original.md)
remain readable and byte-identical. Scientific code, canonical protocols,
freezes, licenses and existing binary archives remain in this directory.
Large JSON/JSONL results and logs are stored losslessly in checksum-pinned
payloads under [ai-memory-book-evidence](../ai-memory-book-evidence/README.md).
No score, question, source, failed attempt or historical result was removed.

Use the current `reproduce.sh` with the original arguments. It restores all
five original bundles as siblings into a fresh external directory, verifies
all 399 original files, then launches the exact original script with the same
arguments and original working directory. `reproduce.original.sh` exposes
that original launcher for review. These packaging steps run no benchmark
queries themselves.

For sparse checkouts, retain **the complete artifacts tree**, including the
shared restorer and all five bundles:

```sh
git sparse-checkout set benchmarks/leaderboard/artifacts
python3 benchmarks/leaderboard/artifacts/ai-memory-book-evidence/restore.py \\
  --destination /absolute/existing-parent/new-evidence-directory
```

Run direct offline audit commands and inspect relative data links in the
restored original layout. The original guide's older sparse-checkout examples
describe that original layout, not this compact storage layout. See the
[shared restoration guide](../ai-memory-book-evidence/README.md) for complete
commands, immutable provenance and actual packaging verification.
"""
        if bundle == "ai-memory-book-longmemeval-s":
            notice += r"""

### Prepared LongMemEval-S replay

The current `replay.sh` also restores the exact original evidence first.
It preserves `LME_PYTHON`, `LME_DATA_FILE`, the output argument and caller cwd:

```sh
LME_PYTHON=/absolute/path/to/pinned-native-python \
  bash benchmarks/leaderboard/artifacts/ai-memory-book-longmemeval-s/replay.sh \
  /absolute/path/to/new-replay-output
```

`replay.original.sh` exposes the unchanged archived launcher for inspection.
The original harness and reference checks are performed in the restored layout.
"""
        (directory / "README.md").write_text(first + notice)
    return {
        "source_commit": SOURCE_COMMIT,
        "original_files": len(original),
        "original_bytes": index["total_bytes"],
        "packed_files": sum(item["files"] for item in index["archives"]),
        "packed_original_bytes": sum(item["uncompressed_bytes"] for item in index["archives"]),
        "compressed_payload_bytes": sum(item["bytes"] for item in index["archives"]),
        "index_sha256": index_hash,
        "output": str(output),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-checkout", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(build(args.source_checkout, args.output), indent=2))


if __name__ == "__main__":
    main()
