"""Verify or restore every archived context-.25 evidence byte without inference."""

from __future__ import annotations

import argparse
import hashlib
import io
import gzip
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import tarfile

PACKAGE = Path(__file__).resolve().parent
REPOSITORY = PACKAGE.parents[3]
INDEX_SHA256 = "df8efc59ce2ff84c8c974be28db62d2d59922d6ec697552a4aa75476beba536e"
SCIENTIFIC_COMMIT = "33b2dd402067dbedc42658830634a81fb6a18f99"
HARNESS_COMMIT = "8916d41abbe2022cbfa9bc631e580a66fbb230b9"


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def overlap(left: Path, right: Path) -> bool:
    return left.is_relative_to(right) or right.is_relative_to(left)


def relative(value: str) -> Path:
    name = PurePosixPath(value)
    require(
        bool(value)
        and not name.is_absolute()
        and str(name) == value
        and all(part not in (".", "..", "") for part in name.parts)
        and "\\" not in value
        and ":" not in value
        and not any(ord(char) < 32 for char in value),
        "Noncanonical evidence path",
    )
    return Path(*name.parts)


def source(relative_path: str) -> Path:
    path = PACKAGE / relative(relative_path)
    require(
        path.resolve() == path and stat.S_ISREG(path.lstat().st_mode),
        "Evidence source alias or non-file",
    )
    return path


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
    path = source("evidence-index.json")
    require(digest(path) == INDEX_SHA256, "Evidence index changed")
    index = read_index_payload(json.loads(path.read_bytes()))
    require(
        index["format"] == 1
        and index["scientific_commit"] == SCIENTIFIC_COMMIT
        and index["harness_commit"] == HARNESS_COMMIT,
        "Wrong evidence provenance",
    )
    files = index["files"]
    names = {entry["path"] for entry in files}
    require(
        len(files) == len(names) == index["file_count"], "Evidence population mismatch"
    )
    require(index["archive"]["path"] == "evidence.tar.gz", "Unknown evidence archive")
    for entry in files:
        path = relative(entry["path"])
        require(
            not any(str(parent) in names for parent in path.parents),
            "Overlapping evidence files",
        )
        require(
            type(entry["bytes"]) is int
            and entry["bytes"] >= 0
            and entry["mode"] in ("100644", "100755")
            and re.fullmatch(r"[0-9a-f]{64}", entry["sha256"]) is not None,
            "Invalid evidence identity",
        )
        require(entry["storage"] in ("readable", "packed"), "Unknown evidence storage")
        expected = (
            "readable/" + entry["path"]
            if entry["storage"] == "readable"
            else "evidence.tar.gz"
        )
        require(entry["stored_at"] == expected, "Wrong evidence location")
    require(
        sum(entry["bytes"] for entry in files) == index["total_bytes"],
        "Evidence byte total mismatch",
    )
    packed = [entry for entry in files if entry["storage"] == "packed"]
    require(
        len(packed) == index["archive"]["files"]
        and sum(entry["bytes"] for entry in packed)
        == index["archive"]["uncompressed_bytes"],
        "Packed population mismatch",
    )
    return index


def copy_stream(stream, entry: dict, target: Path | None = None) -> None:
    remaining = entry["bytes"]
    checksum = hashlib.sha256()
    output = None
    try:
        if target is not None:
            target.parent.mkdir(parents=True, exist_ok=True)
            output = target.open("xb")
        while remaining:
            block = stream.read(min(remaining, 1024 * 1024))
            require(bool(block), "Truncated evidence file")
            remaining -= len(block)
            checksum.update(block)
            if output is not None:
                output.write(block)
        require(
            stream.read(1) == b"" and checksum.hexdigest() == entry["sha256"],
            "Evidence content mismatch: " + entry["path"],
        )
    finally:
        if output is not None:
            output.close()
    if target is not None:
        target.chmod(int(entry["mode"], 8) & 0o777)


def walk(index: dict, destination: Path | None = None) -> None:
    for entry in index["files"]:
        if entry["storage"] == "readable":
            path = source(entry["stored_at"])
            require(
                bool(path.stat().st_mode & stat.S_IXUSR) == (entry["mode"] == "100755"),
                "Readable source Git mode changed",
            )
            with path.open("rb") as stream:
                copy_stream(
                    stream,
                    entry,
                    destination / relative(entry["path"]) if destination else None,
                )
    archive_pin = index["archive"]
    archive_path = source(archive_pin["path"])
    require(
        archive_path.stat().st_size == archive_pin["bytes"]
        and digest(archive_path) == archive_pin["sha256"],
        "Evidence archive changed",
    )
    expected = {
        entry["path"]: entry for entry in index["files"] if entry["storage"] == "packed"
    }
    seen = set()
    with tarfile.open(archive_path, "r:gz") as archive:
        for member in archive:
            relative(member.name)
            require(
                member.name in expected and member.name not in seen,
                "Unexpected or duplicate evidence member",
            )
            entry = expected[member.name]
            require(
                member.isfile()
                and not member.issym()
                and not member.islnk()
                and member.size == entry["bytes"]
                and member.mode == (int(entry["mode"], 8) & 0o777),
                "Invalid evidence member",
            )
            seen.add(member.name)
            stream = archive.extractfile(member)
            require(stream is not None, "Missing evidence stream")
            with stream:
                copy_stream(
                    stream,
                    entry,
                    destination / relative(member.name) if destination else None,
                )
    require(seen == set(expected), "Evidence member missing")


def verify() -> dict:
    index = load_index()
    walk(index)
    return index


def fresh_destination(value: Path, protected: tuple[Path, ...] = ()) -> Path:
    path = value.expanduser().absolute()
    require(
        not path.exists() and not path.is_symlink(),
        "Destination must be fresh; nothing is replaced",
    )
    require(
        path.parent.is_dir() and path.parent.resolve() == path.parent,
        "Destination parent must exist without symlink aliases",
    )
    require(
        os.access(path.parent, os.W_OK | os.X_OK), "Destination parent must be writable"
    )
    path = path.resolve()
    require(
        not any(overlap(path, item.resolve()) for item in (REPOSITORY, *protected)),
        "Destination overlaps a source or input path",
    )
    return path


def restore(value: Path) -> dict:
    destination = fresh_destination(value)
    index = verify()
    destination.mkdir(exist_ok=False)
    walk(index, destination)
    for entry in index["files"]:
        path = destination / relative(entry["path"])
        require(
            digest(path) == entry["sha256"]
            and path.stat().st_size == entry["bytes"]
            and stat.S_IMODE(path.stat().st_mode) == (int(entry["mode"], 8) & 0o777),
            "Restored evidence differs",
        )
    receipt = {
        "status": "PASS",
        "files": index["file_count"],
        "bytes": index["total_bytes"],
        "index_sha256": INDEX_SHA256,
        "all_original_hashes_and_modes_match": True,
        "fresh_inference": False,
        "destination": str(destination),
    }
    with (destination / ".restore-receipt.json").open("x") as output:
        json.dump(receipt, output, indent=2)
        output.write("\n")
    return receipt


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--verify-only", action="store_true")
    actions.add_argument("--destination", type=Path)
    args = parser.parse_args()
    if args.verify_only:
        index = verify()
        print(
            json.dumps(
                {
                    "status": "PASS",
                    "verified_files": index["file_count"],
                    "fresh_inference": False,
                }
            )
        )
    else:
        print(json.dumps(restore(args.destination), indent=2))


if __name__ == "__main__":
    main()
