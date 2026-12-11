"""Check published JSON gzip bytes with native and streaming stdlib compressors."""

from __future__ import annotations

import ast
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import zlib

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
PACKAGES = (HERE, HERE.parent / "ai-memory-book-convomem-context025")
HEADER = bytes.fromhex("1f8b0800000000000203")


def require(value: bool, reason: str) -> None:
    if not value:
        raise ValueError(reason)


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def stream_compress(data: bytes, compresslevel: int = 9, *, mtime: int = 0) -> bytes:
    require(compresslevel == 9 and mtime == 0, "Unexpected compression arguments")
    buffer = io.BytesIO()
    with gzip.GzipFile(
        fileobj=buffer, filename="", mode="wb", compresslevel=compresslevel, mtime=mtime
    ) as stream:
        stream.write(data)
    return buffer.getvalue()


def main() -> None:
    native_compress = gzip.compress
    published = []
    fixtures = compression_checks = native_mismatches = streaming_mismatches = 0
    native_os = set()
    for number, package in enumerate(PACKAGES):
        module_name = "gzip_inventory_pack_" + str(number)
        spec = importlib.util.spec_from_file_location(module_name, package / "pack.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        syntax = ast.parse((package / "pack.py").read_text())
        calls = [node for node in ast.walk(syntax) if isinstance(node, ast.Call)]
        require(
            sum(isinstance(node.func, ast.Name) and node.func.id == "canonical_gzip"
                for node in calls) == 1,
            "Inventory builder no longer uses the canonical compressor",
        )
        files = [package / "evidence-index.full.json.gz"]
        files += sorted((package / "validation").glob("pre-index-gzip-*.json.gz"))
        cases = [(path.name, gzip.decompress(path.read_bytes()), path.read_bytes()) for path in files]
        cases += [("empty", b"", None), ("utf8-json", '{"evidence":"原件 é 保留"}\n'.encode(), None)]
        for name, raw, expected in cases:
            fixtures += 1
            native = native_compress(raw, compresslevel=9, mtime=0)
            streamed = stream_compress(raw)
            native_os.add(native[9])
            require(streamed[:9] == HEADER[:9] and streamed[9] == 255, "Streaming gzip header differs")
            corrected_native = module.canonical_gzip(raw)
            try:
                gzip.compress = stream_compress
                corrected_stream = module.canonical_gzip(raw)
            finally:
                gzip.compress = native_compress
            require(corrected_native == corrected_stream, "Native and streaming output differ")
            for corrected in (corrected_native, corrected_stream):
                compression_checks += 1
                require(corrected[:10] == HEADER and gzip.decompress(corrected) == raw,
                        "Canonical header or original bytes differ")
            if expected is not None:
                require(corrected_native == expected, "Published compressed bytes changed: " + name)
                for before in (native, streamed):
                    differences = [i for i, (a, b) in enumerate(zip(before, expected)) if a != b]
                    require(len(before) == len(expected) and differences in ([], [9]),
                            "Compression differs beyond the OS byte")
                native_mismatches += native != expected
                streaming_mismatches += streamed != expected
                published.append({"path": str((package / ("validation" if name.startswith("pre-index-") else "") / name).relative_to(HERE.parent)),
                                  "bytes": len(expected), "sha256": sha(expected)})
    bootstrap = ast.parse((PACKAGES[1] / "bootstrap.py").read_text())
    require(any(isinstance(node, ast.ImportFrom) and node.module == "pack"
                and any(name.name == "canonical_gzip" for name in node.names)
                for node in ast.walk(bootstrap)), "Bootstrap must import its package compressor")
    require(any(isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                and node.func.id == "canonical_gzip" for node in ast.walk(bootstrap)),
            "Bootstrap receipt must use canonical JSON compression")
    require(not any(isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                    and isinstance(node.func.value, ast.Name) and node.func.value.id == "gzip"
                    and node.func.attr == "compress" for node in ast.walk(bootstrap)),
            "Bootstrap has an unnormalized gzip.compress call")
    archives = sorted((HERE / "payloads").glob("*.tar.gz")) + [PACKAGES[1] / "evidence.tar.gz"]
    for archive in archives:
        require(archive.read_bytes()[:10] == HEADER[:9] + b"\xff", "Existing tar gzip header changed")
    print(json.dumps({
        "status": "PASS", "python": sys.version.split()[0], "executable": sys.executable,
        "zlibCompile": zlib.ZLIB_VERSION, "zlibRuntime": zlib.ZLIB_RUNTIME_VERSION,
        "fixtureCases": fixtures, "compressionChecks": compression_checks,
        "nativeOSBytesObserved": sorted(native_os), "streamingOSByteObserved": 255,
        "nativePublishedMismatchesBeforeNormalization": native_mismatches,
        "streamingPublishedMismatchesBeforeNormalization": streaming_mismatches,
        "bothBuildersPreservePublishedBytes": True, "bootstrapUsesSameCompressor": True,
        "existingTarHeadersUnchanged": len(archives), "publishedFiles": published,
        "freshInference": False,
    }, separators=(",", ":")))


if __name__ == "__main__":
    main()
