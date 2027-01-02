"""Build the lossless context-.25 evidence package from immutable Git blobs."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

SCIENTIFIC_COMMIT = "33b2dd402067dbedc42658830634a81fb6a18f99"
HARNESS_COMMIT = "8916d41abbe2022cbfa9bc631e580a66fbb230b9"
REPORT = "benchmarks/reports/round5-20261211/"
QUALITY = REPORT + "convomem-quality/"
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


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def git(repository: Path, *arguments: str) -> bytes:
    return subprocess.check_output(["git", "-C", str(repository), *arguments])


def tree(repository: Path, commit: str) -> dict[str, tuple[str, str]]:
    result = {}
    for line in git(repository, "ls-tree", "-rz", commit).split(b"\0"):
        if not line:
            continue
        metadata, name = line.split(b"\t")
        mode, kind, blob = metadata.decode().split()
        require(
            kind == "blob" and mode in ("100644", "100755"), "Unexpected Git object"
        )
        result[name.decode()] = (mode, blob)
    return result


def readable(name: str) -> bool:
    # New code, unique protocols and explanations stay directly reviewable.
    # The complete earlier closure is also archived and linked to immutable source.
    if not name.startswith(REPORT):
        return name == "LICENSE"
    path = Path(name)
    return path.suffix in (".py", ".mjs", ".md") or path.name in (
        "plan.json",
        "development-freeze.json",
        "full-freeze.json",
        "portable-freeze.json",
        "publication-closure.json",
    )


def replace(path: Path, data: bytes, mode: str = "100644") -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    require(not path.is_symlink(), "Refuse a symlink packaging target")
    descriptor, temporary = tempfile.mkstemp(prefix=".context025-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as output:
            output.write(data)
        os.chmod(temporary, int(mode, 8) & 0o777)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repository", type=Path, required=True)
    parser.add_argument(
        "--validation-commit", help="Optional later immutable portable-result commit"
    )
    args = parser.parse_args()
    repository = args.repository.resolve()
    scientific = tree(repository, SCIENTIFIC_COMMIT)
    harness = tree(repository, HARNESS_COMMIT)
    closure_raw = git(
        repository,
        "show",
        SCIENTIFIC_COMMIT + ":" + QUALITY + "publication-closure.json",
    )
    closure = json.loads(closure_raw)
    require(len(closure["files"]) == 87, "Original 87-file closure changed")
    selected = {}
    for entry in closure["files"]:
        name = entry["path"]
        mode, blob = scientific[name]
        raw = git(repository, "cat-file", "blob", blob)
        require(
            len(raw) == entry["bytes"] and digest(raw) == entry["sha256"],
            "Scientific closure mismatch",
        )
        require(
            harness[name] == scientific[name],
            "Harness changed a scientific closure blob",
        )
        selected[name] = (SCIENTIFIC_COMMIT, mode, blob, raw)
    for name, (mode, blob) in harness.items():
        if (
            name == "LICENSE"
            or name.startswith(QUALITY)
            or name.startswith(REPORT + "dialogue/")
            or (
                name.startswith(REPORT + "convomem-quality-")
                and name.endswith("audit.json")
            )
        ):
            raw = git(repository, "cat-file", "blob", blob)
            if name in selected:
                require(
                    selected[name][3] == raw, "Scientific bytes differ from harness"
                )
            else:
                selected[name] = (HARNESS_COMMIT, mode, blob, raw)
    if args.validation_commit:
        require(
            re.fullmatch(r"[0-9a-f]{40}", args.validation_commit) is not None,
            "Full validation commit required",
        )
        for name, (mode, blob) in tree(repository, args.validation_commit).items():
            if name.startswith(QUALITY + "portable-validation/") or name.startswith(
                REPORT + "convomem-quality-portable-"
            ):
                raw = git(repository, "cat-file", "blob", blob)
                if name in selected:
                    require(
                        selected[name][3] == raw,
                        "Existing immutable validation evidence changed",
                    )
                else:
                    selected[name] = (args.validation_commit, mode, blob, raw)
    entries = []
    packed = {}
    for name, (commit, mode, blob, raw) in sorted(selected.items()):
        stored = "readable/" + name if readable(name) else "evidence.tar.gz"
        entries.append(
            {
                "path": name,
                "bytes": len(raw),
                "sha256": digest(raw),
                "mode": mode,
                "git_blob": blob,
                "source_commit": commit,
                "source_url": "https://github.com/Afloat16/AI-Memory-Book/blob/"
                + commit
                + "/"
                + name,
                "storage": "readable" if readable(name) else "packed",
                "stored_at": stored,
            }
        )
        if readable(name):
            replace(PACKAGE / stored, raw, mode)
        else:
            packed[name] = (mode, raw)
    buffer = io.BytesIO()
    with gzip.GzipFile(
        fileobj=buffer, mode="wb", filename="", compresslevel=9, mtime=0
    ) as compressed:
        with tarfile.open(
            fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT
        ) as archive:
            for name, (mode, raw) in sorted(packed.items()):
                member = tarfile.TarInfo(name)
                member.size = len(raw)
                member.mode = int(mode, 8) & 0o777
                member.mtime = member.uid = member.gid = 0
                member.uname = member.gname = ""
                archive.addfile(member, io.BytesIO(raw))
    payload = buffer.getvalue()
    index = {
        "format": 1,
        "scientific_commit": SCIENTIFIC_COMMIT,
        "harness_commit": HARNESS_COMMIT,
        "validation_commit": args.validation_commit,
        "original_scientific_closure_files": 87,
        "file_count": len(entries),
        "total_bytes": sum(entry["bytes"] for entry in entries),
        "archive": {
            "path": "evidence.tar.gz",
            "bytes": len(payload),
            "sha256": digest(payload),
            "files": len(packed),
            "uncompressed_bytes": sum(len(raw) for _, raw in packed.values()),
        },
        "complete_development_candidates": 7,
        "original_full_trials": [1, 2, 3],
        "separate_portable_validation": bool(args.validation_commit),
        "files": entries,
    }
    # Keep the inventory navigable: one complete original-file identity per line.
    metadata = {key: value for key, value in index.items() if key != "files"}
    encoded = json.dumps(metadata, indent=2, ensure_ascii=False)[:-2] + ',\n  "files": [\n'
    encoded += ",\n".join(
        "    " + json.dumps(entry, separators=(",", ":"), ensure_ascii=False)
        for entry in index["files"]
    )
    encoded += "\n  ]\n}\n"
    require(json.loads(encoded) == index, "Compact inventory changed its contents")
    raw_index = encoded.encode()
    inventory = canonical_gzip(raw_index)
    summary = dict(metadata)
    summary.update(
        inventory_format="gzip-json-v1",
        inventory={
            "path": "evidence-index.full.json.gz",
            "bytes": len(inventory),
            "sha256": digest(inventory),
            "raw_bytes": len(raw_index),
            "raw_sha256": digest(raw_index),
        },
    )
    raw_summary = (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode()
    replace(PACKAGE / "evidence.tar.gz", payload)
    replace(PACKAGE / "evidence-index.full.json.gz", inventory)
    replace(PACKAGE / "evidence-index.json", raw_summary)
    verifier = PACKAGE / "evidence.py"
    code = verifier.read_text()
    replacement = 'INDEX_SHA256 = "' + digest(raw_summary) + '"'
    code, count = re.subn(
        r'^INDEX_SHA256 = "[0-9a-f]{64}"$', replacement, code, flags=re.MULTILINE
    )
    require(count == 1, "Expected exactly one package index pin")
    replace(verifier, code.encode())
    print(
        json.dumps(
            {key: value for key, value in index.items() if key != "files"}, indent=2
        )
    )
    print("index_sha256=" + digest(raw_summary))


if __name__ == "__main__":
    main()
