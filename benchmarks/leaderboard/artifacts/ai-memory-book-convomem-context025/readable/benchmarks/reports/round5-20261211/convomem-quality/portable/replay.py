"""Separately recorded portable replay of the unchanged frozen scientific policy."""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import gzip
import hashlib
import importlib.metadata as metadata
import importlib.util
import json
import os
from pathlib import Path
import platform
import re
import sqlite3
import subprocess
import sys
from time import perf_counter
import uuid

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
WRAPPER_ROOT = HERE.parents[4]
PARENT_COMMIT = "33b2dd402067dbedc42658830634a81fb6a18f99"
PARENT_FREEZE_SHA256 = "5bb2a941570d6f6a914fc8b663205eebd62b43c501c1069d8350282bb201384c"
PARENT_FREEZE_REL = "benchmarks/reports/round5-20261211/convomem-quality/full-freeze.json"
NUMERIC_PACKAGES = ("numpy", "onnxruntime", "tokenizers")
FINGERPRINT_PACKAGES = (*NUMERIC_PACKAGES, "tiktoken", "ai-memory-book")


def require(value, reason):
    if not value:
        raise ValueError(reason)


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def sha_bytes(value):
    return hashlib.sha256(value).hexdigest()


def sha(path):
    return sha_bytes(Path(path).read_bytes())


def utc():
    return datetime.now(timezone.utc).isoformat()


def read_parent(source_root):
    path = source_root / PARENT_FREEZE_REL
    require(sha(path) == PARENT_FREEZE_SHA256, "Read-only parent full freeze changed")
    parent = json.loads(path.read_bytes())
    require(parent["variant"] == "convomem-quality-full-regression", "Wrong parent scientific record")
    return parent


def verify_git_files(root, commit, pins, require_head=True):
    require(re.fullmatch(r"[0-9a-f]{40}", commit) is not None, "Exact published commit required")
    if require_head:
        head = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
        require(head == commit, "Checkout HEAD differs from the declared published source")
    for rel, expected in pins.items():
        require(sha(root / rel) == expected, "Source file changed: " + rel)
        blob = subprocess.check_output(["git", "-C", str(root), "show", commit + ":" + rel])
        require(sha_bytes(blob) == expected, "Published source blob changed: " + rel)


def verify_parent_source(source_root, parent):
    pins = dict(parent["sourceHashes"])
    pins.update({"src/memory_book/" + rel: value for rel, value in parent["coreSourceHashes"].items()})
    pins[PARENT_FREEZE_REL] = PARENT_FREEZE_SHA256
    verify_git_files(source_root, PARENT_COMMIT, pins)
    subprocess.run(["git", "-C", str(source_root), "diff", "--quiet", "HEAD", "--"], check=True)
    untracked = subprocess.check_output(["git", "-C", str(source_root), "ls-files", "--others", "--exclude-standard"], text=True)
    require(not untracked.strip(), "Use a complete clean parent checkout; keep replay code/results outside it")
    return len(pins)


def verify_installed_core(parent):
    import memory_book
    from memory_book._text_backend import NATIVE
    require(NATIVE is not None, "A rebuilt native backend is required")
    core = Path(memory_book.__file__).resolve().parent
    for rel, expected in parent["coreSourceHashes"].items():
        require(sha(core / rel) == expected, "Installed core source differs: " + rel)
    for name in NUMERIC_PACKAGES:
        require(metadata.version(name) == parent["runtime"][name], "Frozen numerical package version differs: " + name)
    require(metadata.version("tiktoken") == "0.12.0", "Frozen source benchmark dependency tiktoken==0.12.0 required")
    return core, Path(NATIVE.__file__).resolve()


def fingerprint_distribution(name):
    distribution = metadata.distribution(name)
    entries = []
    for relative in sorted(distribution.files or [], key=str):
        if str(relative).endswith((".pyc", ".pyo")):
            continue
        path = Path(distribution.locate_file(relative))
        if path.is_file():
            entries.append({"path": str(relative), "bytes": path.stat().st_size, "sha256": sha(path)})
    require(entries, "Installed package has no auditable file manifest: " + name)
    identity = {"version": distribution.version, "files": len(entries),
                "bytes": sum(row["bytes"] for row in entries), "installedFilesSha256": sha_bytes(canonical(entries))}
    return identity, entries


def cpu_identity():
    result = {"machine": platform.machine(), "processor": platform.processor(), "logicalCpuCount": os.cpu_count()}
    if hasattr(os, "sched_getaffinity"):
        result["affinity"] = sorted(os.sched_getaffinity(0))
    cpuinfo = Path("/proc/cpuinfo")
    if cpuinfo.is_file():
        first = cpuinfo.read_text().split("\n\n", 1)[0]
        result["firstProcessor"] = {key.strip(): value.strip() for line in first.splitlines()
                                    if ":" in line for key, value in [line.split(":", 1)]
                                    if key.strip() in ("vendor_id", "cpu family", "model", "model name", "stepping", "microcode", "flags")}
    quota = Path("/sys/fs/cgroup/cpu.max")
    if quota.is_file():
        result["cgroupCpuMax"] = quota.read_text().strip()
    return result


def capture_runtime(parent):
    _, native = verify_installed_core(parent)
    import onnxruntime as ort
    identities, files = {}, {}
    for name in FINGERPRINT_PACKAGES:
        identities[name], files[name] = fingerprint_distribution(name)
    executable = Path(sys.executable).resolve()
    runtime = {"python": sys.version, "pythonExecutableSha256": sha(executable),
               "pythonImplementation": platform.python_implementation(), "pythonCacheTag": sys.implementation.cache_tag,
               "nativeBinarySha256": sha(native), "platform": platform.platform(), "cpu": cpu_identity(),
               "sqliteVersion": sqlite3.sqlite_version,
               "numericVersions": {name: metadata.version(name) for name in NUMERIC_PACKAGES},
               "packageFingerprints": identities, "onnxBuildInfo": ort.get_build_info(),
               "availableProviders": ort.get_available_providers()}
    locations = {"pythonExecutable": str(executable), "nativeBinary": str(native)}
    return runtime, files, locations


def differences_from_parent(runtime, parent):
    values = {"python": runtime["python"], "nativeBinarySha256": runtime["nativeBinarySha256"],
              "platform": runtime["platform"], **runtime["numericVersions"]}
    return {name: {"parent": parent["runtime"].get(name), "actual": value}
            for name, value in values.items() if value != parent["runtime"].get(name)}


def verify_models(parent, model_root):
    reranker_root, embedding_root = model_root / "reranker", model_root / "embedding"
    require(json.loads((reranker_root / "manifest.json").read_bytes()) == parent["models"]["reranker"], "Reranker manifest changed")
    for name, pin in parent["models"]["reranker"]["files"].items():
        path = reranker_root / name
        require(path.stat().st_size == pin["bytes"] and sha(path) == pin["sha256"], "Reranker bytes changed: " + name)
    for pin in parent["models"]["embedding"]["files"]:
        path = embedding_root / pin["path"]
        require(path.stat().st_size == pin["bytes"] and sha(path) == pin["sha256"], "Embedding bytes changed: " + pin["path"])


def session_settings(session):
    options = session.get_session_options()
    return {"providers": session.get_providers(), "providerOptions": session.get_provider_options(),
            "intraOpThreads": options.intra_op_num_threads, "interOpThreads": options.inter_op_num_threads,
            "executionMode": str(options.execution_mode), "graphOptimizationLevel": str(options.graph_optimization_level)}


def load_scientific_models(source_root, parent, model_root):
    verify_models(parent, model_root)
    sys.path.insert(0, str(source_root))
    sys.path.insert(0, str(source_root / "benchmarks/reports/round3-20261210/dialogue-neural"))
    from rerank import CrossEncoder
    from memory_book.semantic import SemanticModel
    from benchmarks.dialogue_multihop import HybridSelection
    tick = perf_counter()
    reranker = CrossEncoder(model_root / "reranker")
    embedding = SemanticModel(model_root / "embedding")
    require(embedding.identity == parent["models"]["embedding"], "Loaded embedding identity changed")
    settings = {"reranker": session_settings(reranker.s), "embedding": session_settings(embedding.session)}
    require(settings["reranker"]["providers"] == ["CPUExecutionProvider"] and settings["embedding"]["providers"] == ["CPUExecutionProvider"], "Original CPU providers required")
    require((settings["reranker"]["intraOpThreads"], settings["reranker"]["interOpThreads"], settings["embedding"]["intraOpThreads"], settings["embedding"]["interOpThreads"]) == (2, 1, 1, 1), "Original thread settings changed")
    return reranker, embedding, HybridSelection(**parent["selection"]), settings, (perf_counter() - tick) * 1000


def original_transfer(source_root):
    path = source_root / "benchmarks/reports/round4-20261211/convomem/hybrid-transfer/transfer_worker.py"
    spec = importlib.util.spec_from_file_location("portable_parent_transfer", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def protect_output(output, protected):
    require(not output.exists() and not output.is_symlink(), "New replay output directory required")
    out = output.resolve()
    for path in protected:
        target = path.resolve()
        require(out != target and out not in target.parents and target not in out.parents, "Output overlaps a protected source/model/input path")


def audit_runtime(output, source_root):
    parent = read_parent(source_root)
    receipt = json.loads((output / "portable-execution.json").read_bytes())
    require(receipt["parentFreezeSha256"] == PARENT_FREEZE_SHA256 and receipt["strictParentRuntimeExecution"] is False, "Wrong replay runtime contract")
    runtime, files, _ = capture_runtime(parent)
    require(runtime == receipt["actualRuntime"], "Current installed runtime differs from the actual replay runtime receipt")
    stored = output / "runtime-files.json.gz"
    require(sha(stored) == receipt["runtimeFilesSha256"], "Runtime file manifest changed")
    require(json.loads(gzip.decompress(stored.read_bytes())) == files, "Current installed package file bytes differ")
    require(receipt["runtimeDifferencesFromParent"] == differences_from_parent(runtime, parent), "Runtime difference disclosure changed")
    print(json.dumps({"status": "Actual installed runtime independently rehashed without model inference", "portableExecutionSha256": sha(output / "portable-execution.json"), "runtimeFilesSha256": sha(stored)}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--portable-freeze", type=Path)
    parser.add_argument("--portable-source-commit")
    parser.add_argument("--source-input", type=Path)
    parser.add_argument("--model-root", type=Path)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--artifact", action="append", type=Path, default=[])
    parser.add_argument("--audit-runtime", type=Path)
    args = parser.parse_args()
    source_root = args.source_root.resolve()
    if args.audit_runtime is not None:
        audit_runtime(args.audit_runtime.resolve(), source_root)
        return
    require(all(value is not None for value in (args.portable_freeze, args.portable_source_commit, args.source_input, args.model_root, args.out)), "All replay inputs and exact published portable source commit are required")
    parent = read_parent(source_root)
    manifest = json.loads(args.portable_freeze.read_bytes())
    require(manifest["variant"] == "separate-portable-replay" and manifest["parentFreezeSha256"] == PARENT_FREEZE_SHA256 and manifest["parentSourceCommit"] == PARENT_COMMIT, "Wrong replay manifest/parent")
    own_pins = {str((HERE / name).relative_to(WRAPPER_ROOT)): expected for name, expected in manifest["wrapperHashes"].items()}
    own_pins[str(args.portable_freeze.resolve().relative_to(WRAPPER_ROOT))] = sha(args.portable_freeze)
    verify_git_files(WRAPPER_ROOT, args.portable_source_commit, own_pins)
    parent_pins = verify_parent_source(source_root, parent)
    require(sha(args.source_input) == parent["inputs"]["sourceOnly"]["sha256"], "Original source-only input changed")
    protect_output(args.out, (source_root, WRAPPER_ROOT, args.model_root, args.source_input, args.portable_freeze))
    runtime, runtime_files, locations = capture_runtime(parent)
    transfer = original_transfer(source_root)
    queries = json.loads(args.source_input.read_bytes())
    require(type(queries) is list and len(queries) == 525, "All 525 source-only queries required")
    require(sum(transfer.source_count(query) for query in queries) == 24696, "All 24,696 original messages required")
    reranker, embedding, selection, settings, model_ms = load_scientific_models(source_root, parent, args.model_root)
    artifact_receipts = [{"name": artifact.name, "bytes": artifact.stat().st_size, "sha256": sha(artifact)} for artifact in args.artifact]
    args.out.mkdir(parents=True, exist_ok=False)
    files_path = args.out / "runtime-files.json.gz"
    files_path.write_bytes(gzip.compress(canonical(runtime_files), compresslevel=9, mtime=0))
    receipt = {"kind": "separately recorded portable runtime replay", "strictParentRuntimeExecution": False,
               "executionId": str(uuid.uuid4()), "pid": os.getpid(), "startedAt": utc(),
               "parentSourceCommit": PARENT_COMMIT, "sourceBaseCommit": parent["sourceBaseCommit"],
               "parentFreezeSha256": PARENT_FREEZE_SHA256, "portableSourceCommit": args.portable_source_commit,
               "portableFreezeSha256": sha(args.portable_freeze), "wrapperHashes": manifest["wrapperHashes"],
               "sourceOnlySha256": sha(args.source_input), "parentPublishedFilesVerified": parent_pins,
               "actualRuntime": runtime, "runtimeLocations": locations,
               "runtimeDifferencesFromParent": differences_from_parent(runtime, parent),
               "runtimeFilesSha256": sha(files_path), "availableBuildArtifactHashes": artifact_receipts,
               "onnxSessionSettings": settings, "modelLoadMs": model_ms,
               "selection": parent["selection"], "models": parent["models"],
               "inputQuestions": 525, "sourceMessages": 24696,
               "scope": "New runtime observation; never a fourth original frozen trial; no ranking or performance parity assumed"}
    receipt_path = args.out / "portable-execution.json"
    receipt_path.write_text(json.dumps(receipt, indent=2) + "\n")
    started = perf_counter()
    raw_path = args.out / "retrieval.jsonl"
    with raw_path.open("x", encoding="utf-8") as stream:
        for index, query in enumerate(queries):
            result = {"index": index, **transfer.query_once(query, reranker, embedding, selection)}
            stream.write(json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n")
            stream.flush()
            if (index + 1) % 25 == 0:
                print(json.dumps({"completed": index + 1, "total": 525, "elapsedSeconds": perf_counter() - started}), flush=True)
    completion = {"executionId": receipt["executionId"], "startedAt": receipt["startedAt"], "completedAt": utc(),
                  "portableExecutionSha256": sha(receipt_path), "parentFreezeSha256": PARENT_FREEZE_SHA256,
                  "portableFreezeSha256": sha(args.portable_freeze), "rawSha256": sha(raw_path),
                  "inputQuestions": 525, "sourceMessages": 24696, "durationMs": (perf_counter() - started) * 1000,
                  "status": "Complete separately recorded portable replay; parity requires the independent offline validator"}
    (args.out / "completion.json").write_text(json.dumps(completion, indent=2) + "\n")
    print(json.dumps({"completed": 525, "durationMs": completion["durationMs"], "portableExecutionSha256": completion["portableExecutionSha256"]}), flush=True)


if __name__ == "__main__":
    main()
