"""Fetch the exact original data through a private temporary gzip, without clobbering."""
import sys
sys.dont_write_bytecode = True
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import tempfile
import urllib.request

from artifact_io import load_json, outside_artifacts, publish_file, require, write_json

URL = "https://huggingface.co/datasets/xiaowu0162/longmemeval/resolve/2ec2a557f339b6c0369619b1ed5793734cc87533/longmemeval_s"
SHA = "08d8dad4be43ee2049a22ff5674eb86725d0ce5ff434cde2627e5e8e7e117894"
SIZE = 278025796


def verify_dataset(path, expected_sha=SHA, expected_size=SIZE):
    digest = hashlib.sha256()
    size = 0
    with gzip.open(path, "rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)
            size += len(chunk)
            require(size <= expected_size, "Dataset exceeds pinned byte count")
    require(size == expected_size and digest.hexdigest() == expected_sha,
            f"Dataset differs from original pin: {size} bytes {digest.hexdigest()}")


def download_cached(directory, *, url=URL, expected_sha=SHA, expected_size=SIZE):
    directory = outside_artifacts(directory)
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / "longmemeval_s.json.gz"
    require(not target.is_symlink(), "Dataset cache must not be a symlink")
    if target.exists():
        verify_dataset(target, expected_sha, expected_size)
    else:
        temporary = None
        try:
            digest = hashlib.sha256()
            size = 0
            request = urllib.request.Request(url, headers={"User-Agent": "AI-Memory-Book-reproducible-evaluation/1"})
            with tempfile.NamedTemporaryFile(prefix=".longmemeval_s.", suffix=".download.gz", dir=directory, delete=False) as raw:
                temporary = Path(raw.name)
                with urllib.request.urlopen(request, timeout=60) as response:
                    with gzip.GzipFile(fileobj=raw, mode="wb", filename="", compresslevel=6, mtime=0) as output:
                        while chunk := response.read(1024 * 1024):
                            digest.update(chunk)
                            size += len(chunk)
                            require(size <= expected_size, "Download exceeds pinned byte count")
                            output.write(chunk)
                raw.flush()
                os.fsync(raw.fileno())
            require(size == expected_size and digest.hexdigest() == expected_sha, "Downloaded source differs from pin")
            verify_dataset(temporary, expected_sha, expected_size)
            try:
                publish_file(temporary, target)
            except FileExistsError:
                require(not target.is_symlink(), "Concurrent dataset cache is a symlink")
                verify_dataset(target, expected_sha, expected_size)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
    manifest = {"url": url, "sha256Uncompressed": expected_sha, "bytesUncompressed": expected_size,
                "bytesGzip": target.stat().st_size, "scope": "original LongMemEval-S, not cleaned"}
    try:
        write_json(directory / "dataset.json", manifest)
    except FileExistsError:
        require(load_json(directory / "dataset.json") == manifest, "Existing cache metadata differs from verified dataset")
    return target, manifest


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output-dir", required=True, type=Path)
    args = parser.parse_args()
    _, manifest = download_cached(args.output_dir)
    print(json.dumps(manifest), flush=True)


if __name__ == "__main__":
    main()
