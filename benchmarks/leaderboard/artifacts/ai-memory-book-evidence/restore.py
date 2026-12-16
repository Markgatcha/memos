#!/usr/bin/env python3
"""Verify and restore the complete original evidence snapshot without inference."""

from __future__ import annotations

import argparse
import hashlib
import io
import gzip
import json
import os
import re
import stat
import subprocess
import sys
import tarfile
import tempfile
import uuid
from pathlib import Path, PurePosixPath

sys.dont_write_bytecode = True
PACKAGE = Path(__file__).resolve().parent
ARTIFACTS = PACKAGE.parent
REPOSITORY = ARTIFACTS.parents[2]
SOURCE_COMMIT = "6be63f38383aa838123ed2aa58f30be96070b1bc"
INDEX_SHA256 = "fad7200bade251d56473d5d37056721d41fec2b03d55422db913ae0857e72206"
BUNDLES = (
    "ai-memory-book",
    "ai-memory-book-neural-dialogue",
    "ai-memory-book-longmemeval-s",
    "ai-memory-book-hybrid-dialogue",
    "ai-memory-book-convomem",
)


def require(condition: bool, message: str) -> None:
    """Keep all integrity and destination checks active under python -O."""
    if not condition:
        raise ValueError(message)


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def relative_name(value: str) -> PurePosixPath:
    """Accept one canonical relative archive/file path, never an alias."""
    require(isinstance(value, str) and bool(value), "Missing relative path")
    name = PurePosixPath(value)
    require(
        not name.is_absolute()
        and str(name) == value
        and all(part not in ("", ".", "..") for part in name.parts)
        and "\\" not in value
        and ":" not in value
        and not any(ord(char) < 32 for char in value),
        "Noncanonical or escaping relative path: " + repr(value),
    )
    return name


def overlaps(left: Path, right: Path) -> bool:
    return left.is_relative_to(right) or right.is_relative_to(left)


def source_file(relative: str) -> Path:
    name = relative_name(relative)
    path = ARTIFACTS / Path(*name.parts)
    require(path.resolve() == path, "A source artifact contains a symlink: " + relative)
    require(stat.S_ISREG(path.lstat().st_mode), "Source is not a regular file: " + relative)
    return path


def validate_index(index: dict) -> None:
    """Validate shape, scopes and complete original-file populations before writes."""
    require(index["source_commit"] == SOURCE_COMMIT, "Original evidence revision changed")
    require(set(index["bundles"]) == set(BUNDLES), "Original bundle population changed")
    files = index["files"]
    require(len(files) == index["file_count"] == 399, "Expected all 399 original artifacts")
    names = [entry["path"] for entry in files]
    require(len(set(names)) == len(names), "Repeated original path")
    named = set(names)
    archive_paths = [item["path"] for item in index["archives"]]
    require(len(set(archive_paths)) == len(archive_paths) == 5, "Expected five payload archives")
    for item in index["archives"]:
        relative_name(item["path"])
        require(
            item["path"].startswith("ai-memory-book-evidence/payloads/")
            and type(item["bytes"]) is int
            and item["bytes"] > 0
            and re.fullmatch(r"[0-9a-f]{64}", item["sha256"]) is not None,
            "Invalid archive identity",
        )
    for entry in files:
        name = relative_name(entry["path"])
        require(name.parts[0] in BUNDLES, "Unexpected original bundle")
        require(
            type(entry["bytes"]) is int
            and entry["bytes"] >= 0
            and entry["mode"] in ("100644", "100755")
            and re.fullmatch(r"[0-9a-f]{64}", entry["sha256"]) is not None
            and re.fullmatch(r"[0-9a-f]{40}", entry["git_blob"]) is not None,
            "Invalid original file identity",
        )
        require(
            not any(str(parent) in named for parent in name.parents),
            "An original file overlaps another file's parent",
        )
        relative_name(entry["stored_at"])
        require(entry["storage"] in ("retained", "packed"), "Unknown storage kind")
        require(
            entry["storage"] != "packed" or entry["stored_at"] in archive_paths,
            "Packed file references an unknown archive",
        )
    require(sum(item["bytes"] for item in files) == index["total_bytes"], "Byte total changed")
    for item in index["archives"]:
        members = [
            entry
            for entry in files
            if entry["storage"] == "packed" and entry["stored_at"] == item["path"]
        ]
        require(len(members) == item["files"], "Archive member population changed")
        require(
            sum(entry["bytes"] for entry in members) == item["uncompressed_bytes"],
            "Archive byte total changed",
        )


def read_index_payload(summary: dict) -> dict:
    """Decode a pinned, bounded full inventory before any restoration writes."""
    require(summary.get("inventory_format") == "gzip-json-v1", "Unknown inventory encoding")
    pin = summary["inventory"]
    require(pin["path"] == "evidence-index.full.json.gz", "Unknown inventory payload path")
    require(
        type(pin["raw_bytes"]) is int and 0 < pin["raw_bytes"] <= 10_000_000,
        "Invalid raw inventory size",
    )
    path = PACKAGE / pin["path"]
    require(path.resolve() == path and not path.is_symlink(), "Inventory payload alias")
    payload = path.read_bytes()
    require(
        len(payload) == pin["bytes"]
        and hashlib.sha256(payload).hexdigest() == pin["sha256"],
        "Compressed inventory changed",
    )
    with gzip.GzipFile(fileobj=io.BytesIO(payload), mode="rb") as stream:
        raw = stream.read(pin["raw_bytes"] + 1)
        require(
            len(raw) == pin["raw_bytes"] and stream.read(1) == b"",
            "Raw inventory size differs",
        )
    require(
        hashlib.sha256(raw).hexdigest() == pin["raw_sha256"],
        "Raw inventory hash differs",
    )
    index = json.loads(raw)
    expected = {k: v for k, v in summary.items() if k not in ("inventory_format", "inventory")}
    actual = {k: v for k, v in index.items() if k != "files"}
    require(actual == expected, "Inventory summary differs from full contents")
    return index


def load_index() -> dict:
    path = PACKAGE / "evidence-index.json"
    require(not path.is_symlink(), "Evidence index cannot be a symlink")
    require(digest(path) == INDEX_SHA256, "Evidence index differs from its published source pin")
    index = read_index_payload(json.loads(path.read_bytes()))
    validate_index(index)
    return index


def check_stream(stream, entry: dict, destination: Path | None = None) -> None:
    """Bound reads by the declared original size and hash every copied byte."""
    remaining = entry["bytes"]
    value = hashlib.sha256()
    target = None
    try:
        if destination is not None:
            destination.parent.mkdir(parents=True, exist_ok=True)
            target = destination.open("xb")
        while remaining:
            block = stream.read(min(1024 * 1024, remaining))
            require(bool(block), "Truncated original file: " + entry["path"])
            remaining -= len(block)
            value.update(block)
            if target is not None:
                target.write(block)
        require(stream.read(1) == b"", "Original file is larger than its recorded size")
        require(
            value.hexdigest() == entry["sha256"], "Original content hash changed: " + entry["path"]
        )
    finally:
        if target is not None:
            target.close()
    if destination is not None:
        destination.chmod(int(entry["mode"], 8) & 0o777)


def walk_archive(path: Path, expected: dict[str, dict], destination: Path | None = None) -> None:
    """Read only declared regular members; never use tar extraction APIs."""
    seen = set()
    with tarfile.open(path, "r:gz") as archive:
        for member in archive:
            relative_name(member.name)
            require(member.name in expected, "Unexpected archive member: " + member.name)
            require(member.name not in seen, "Repeated archive member: " + member.name)
            seen.add(member.name)
            entry = expected[member.name]
            require(
                member.isfile() and not member.issym() and not member.islnk(),
                "Archive members must be regular files",
            )
            require(member.size == entry["bytes"], "Archive member size differs")
            require(member.mode == (int(entry["mode"], 8) & 0o777), "Archive member mode differs")
            stream = archive.extractfile(member)
            require(stream is not None, "Missing archive member stream")
            with stream:
                target = (
                    destination / Path(*PurePosixPath(member.name).parts) if destination else None
                )
                check_stream(stream, entry, target)
    require(seen == set(expected), "Missing original files in archive")


def verify_sources(index: dict) -> None:
    """Check all retained bytes and fully decode every payload before creating output."""
    for entry in index["files"]:
        if entry["storage"] == "retained":
            with source_file(entry["stored_at"]).open("rb") as stream:
                check_stream(stream, entry)
    for item in index["archives"]:
        path = source_file(item["path"])
        require(
            path.stat().st_size == item["bytes"] and digest(path) == item["sha256"],
            "Compressed payload changed: " + item["path"],
        )
        members = {
            entry["path"]: entry
            for entry in index["files"]
            if entry["storage"] == "packed" and entry["stored_at"] == item["path"]
        }
        walk_archive(path, members)


def protected_arguments(arguments: list[str]) -> tuple[Path, ...]:
    """Keep restoration outside caller-supplied source, cache, runtime and output paths."""
    options = {
        "--source",
        "--memos",
        "--input-cache",
        "--model-root",
        "--python",
        "--work-dir",
        "--output",
    }
    paths = []
    for position, value in enumerate(arguments):
        option, separator, inline = value.partition("=")
        if option in options:
            candidate = (
                inline
                if separator
                else arguments[position + 1]
                if position + 1 < len(arguments)
                else ""
            )
            if candidate and not candidate.startswith("--"):
                paths.append(Path(candidate).expanduser().resolve())
    if arguments and not arguments[0].startswith("-"):
        paths.append(Path(arguments[0]).expanduser().resolve())
    return tuple(paths)


def caller_write_paths(bundle: str, arguments: list[str]) -> tuple[Path, ...]:
    """Preserve checkout protection for explicit writes after original launchers move."""
    if bundle in ("ai-memory-book", "ai-memory-book-longmemeval-s"):
        values = arguments[:1]
    else:
        values = []
        for position, value in enumerate(arguments):
            option, separator, inline = value.partition("=")
            # The original argparse launchers accept unique long-option abbreviations.
            if (
                option.startswith("--")
                and len(option) > 2
                and any(full.startswith(option) for full in ("--output", "--work-dir"))
            ):
                candidate = (
                    inline
                    if separator
                    else arguments[position + 1]
                    if position + 1 < len(arguments)
                    else ""
                )
                if candidate:
                    values.append(candidate)
    paths = tuple(Path(value).expanduser().resolve() for value in values)
    for path in paths:
        require(
            not overlaps(path, ARTIFACTS),
            "Caller output/work directory overlaps checked-out reference artifacts: " + str(path),
        )
    return paths


def new_destination(value: Path, protected: tuple[Path, ...] = ()) -> Path:
    path = value.expanduser().absolute()
    require(
        not path.exists() and not path.is_symlink(),
        "Choose a fresh destination; existing paths are never replaced",
    )
    require(path.parent.exists() and path.parent.is_dir(), "Destination parent must already exist")
    require(
        path.parent.resolve() == path.parent, "Destination parent cannot contain symlink aliases"
    )
    path = path.resolve()
    require(os.access(path.parent, os.W_OK | os.X_OK), "Destination parent must be writable")
    require(not overlaps(path, REPOSITORY), "Destination overlaps the source checkout")
    require(
        not any(overlaps(path, item) for item in protected),
        "Destination overlaps a caller-supplied input or output",
    )
    return path


def default_destination(protected: tuple[Path, ...]) -> Path:
    """Honor an explicit parent; otherwise try the clone parent and system temp root."""
    name = "ai-memory-book-restored-" + uuid.uuid4().hex
    override = os.environ.get("AI_MEMORY_BOOK_RESTORE_PARENT")
    if override is not None:
        require(bool(override), "The explicit restoration parent cannot be empty")
        return new_destination(Path(override) / name, protected)
    try:
        return new_destination(REPOSITORY.parent / name, protected)
    except (ValueError, OSError) as error:
        reasons = [str(REPOSITORY.parent) + ": " + str(error)]
    try:
        parent = Path(tempfile.gettempdir()).resolve()
        return new_destination(parent / name, protected)
    except (ValueError, OSError) as error:
        reasons.append("temporary directory: " + str(error))
    raise ValueError("No safe writable restoration parent: " + "; ".join(reasons))


def verify_restored(index: dict, root: Path) -> None:
    for entry in index["files"]:
        path = root / Path(*PurePosixPath(entry["path"]).parts)
        require(
            path.resolve() == path and stat.S_ISREG(path.lstat().st_mode),
            "Restored source path is not a regular file",
        )
        require(
            path.stat().st_size == entry["bytes"] and digest(path) == entry["sha256"],
            "Restored file differs: " + entry["path"],
        )
        require(
            stat.S_IMODE(path.stat().st_mode) == (int(entry["mode"], 8) & 0o777),
            "Restored mode differs",
        )
    actual = {
        str(path.relative_to(root))
        for path in root.rglob("*")
        if path.is_file() and path.relative_to(root).as_posix() != ".restore-receipt.json"
    }
    require(actual == {entry["path"] for entry in index["files"]}, "Restored population differs")


def restore(index: dict, destination: Path, protected: tuple[Path, ...] = ()) -> dict:
    destination = new_destination(destination, protected)
    verify_sources(index)
    destination.mkdir(exist_ok=False)
    for entry in index["files"]:
        if entry["storage"] == "retained":
            with source_file(entry["stored_at"]).open("rb") as stream:
                check_stream(stream, entry, destination / Path(*PurePosixPath(entry["path"]).parts))
    for item in index["archives"]:
        members = {
            entry["path"]: entry
            for entry in index["files"]
            if entry["storage"] == "packed" and entry["stored_at"] == item["path"]
        }
        path = source_file(item["path"])
        require(digest(path) == item["sha256"], "Archive changed after preflight")
        walk_archive(path, members, destination)
    verify_restored(index, destination)
    receipt = {
        "status": "PASS",
        "source_commit": SOURCE_COMMIT,
        "index_sha256": INDEX_SHA256,
        "destination": str(destination),
        "restored_files": index["file_count"],
        "restored_bytes": index["total_bytes"],
        "all_original_hashes_and_modes_match": True,
        "fresh_inference": False,
    }
    with (destination / ".restore-receipt.json").open("x") as output:
        json.dump(receipt, output, indent=2)
        output.write("\n")
    return receipt


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--destination",
        type=Path,
        help="A new directory outside the checkout; its parent must exist",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Check all retained and packed evidence with zero writes or queries",
    )
    parser.add_argument(
        "--check-restored", type=Path, help="Read-only verification of an earlier restored snapshot"
    )
    parser.add_argument(
        "--run",
        choices=BUNDLES,
        help="After restoration, launch this bundle's exact original reproduce.sh",
    )
    parser.add_argument(
        "--entrypoint",
        choices=("reproduce.sh", "replay.sh"),
        default="reproduce.sh",
        help="Original launcher; prepared replay is supported for LongMemEval-S",
    )
    parser.add_argument("arguments", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    forwarded = args.arguments[1:] if args.arguments[:1] == ["--"] else args.arguments
    require(not forwarded or args.run is not None, "Forwarded arguments require --run")
    require(
        args.entrypoint == "reproduce.sh" or args.run == "ai-memory-book-longmemeval-s",
        "Prepared replay requires the LongMemEval-S bundle",
    )
    require(
        not args.verify_only or not (args.run or args.destination or args.check_restored),
        "Verification-only cannot launch or restore",
    )
    require(
        not args.check_restored or not (args.run or args.destination),
        "Restored verification cannot launch or restore",
    )
    writes = caller_write_paths(args.run, forwarded) if args.run is not None else ()
    index = load_index()
    if args.verify_only:
        verify_sources(index)
        print(
            json.dumps(
                {
                    "status": "PASS",
                    "verified_original_files": index["file_count"],
                    "fresh_inference": False,
                }
            )
        )
        return 0
    if args.check_restored:
        verify_restored(index, args.check_restored.expanduser().resolve())
        print(
            json.dumps(
                {
                    "status": "PASS",
                    "verified_original_files": index["file_count"],
                    "fresh_inference": False,
                }
            )
        )
        return 0
    protected = (*protected_arguments(forwarded), *writes)
    if args.destination is None:
        require(args.run is not None, "Specify --destination or --run")
        destination = default_destination(protected)
    else:
        destination = args.destination
    receipt = restore(index, destination, protected)
    if args.run is None:
        print(json.dumps(receipt, indent=2))
        return 0
    command = ["bash", str(Path(receipt["destination"]) / args.run / args.entrypoint), *forwarded]
    receipt["launch_command"] = command
    receipt["launch_cwd"] = str(Path.cwd())
    if os.environ.get("AI_MEMORY_BOOK_RESTORE_ONLY") == "1":
        receipt["launch_skipped_for_packaging_check"] = True
        print(json.dumps(receipt, indent=2))
        return 0
    print("Verified original evidence restored to " + receipt["destination"], file=sys.stderr)
    return subprocess.run(command, cwd=Path.cwd(), check=False).returncode


if __name__ == "__main__":
    raise SystemExit(main())
