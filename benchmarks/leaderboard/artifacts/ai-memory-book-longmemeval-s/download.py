"""Fetch the pinned original LongMemEval-S without an uncompressed disk copy."""
import gzip
import hashlib
import json
from pathlib import Path
import time
import urllib.request

ROOT = Path(__file__).resolve().parent
URL = "https://huggingface.co/datasets/xiaowu0162/longmemeval/resolve/2ec2a557f339b6c0369619b1ed5793734cc87533/longmemeval_s"
SHA = "08d8dad4be43ee2049a22ff5674eb86725d0ce5ff434cde2627e5e8e7e117894"
SIZE = 278025796
target = ROOT / "longmemeval_s.json.gz"

if not target.exists():
    h = hashlib.sha256()
    size = 0
    start = time.monotonic()
    request = urllib.request.Request(URL, headers={"User-Agent": "AI-Memory-Book-reproducible-evaluation/1"})
    with urllib.request.urlopen(request, timeout=60) as response, open(str(target) + ".part", "wb") as raw:
        with gzip.GzipFile(fileobj=raw, mode="wb", filename="", compresslevel=6, mtime=0) as output:
            while chunk := response.read(1024 * 1024):
                h.update(chunk)
                size += len(chunk)
                output.write(chunk)
                if size % (32 * 1024 * 1024) == 0:
                    print(json.dumps({"downloadedBytes": size, "seconds": round(time.monotonic() - start, 2)}), flush=True)
    if size != SIZE or h.hexdigest() != SHA:
        raise RuntimeError(f"Unexpected source: {size} bytes {h.hexdigest()}")
    Path(str(target) + ".part").rename(target)
else:
    h = hashlib.sha256()
    size = 0
    with gzip.open(target, "rb") as input_file:
        while chunk := input_file.read(1024 * 1024):
            h.update(chunk)
            size += len(chunk)
    if size != SIZE or h.hexdigest() != SHA:
        raise RuntimeError(f"Unexpected cached source: {size} bytes {h.hexdigest()}")

manifest = {"url": URL, "sha256Uncompressed": SHA, "bytesUncompressed": SIZE,
            "bytesGzip": target.stat().st_size, "scope": "original LongMemEval-S, not cleaned"}
(ROOT / "dataset.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(json.dumps(manifest), flush=True)
