"""Prepare pinned inputs and run three fresh full shared-quality trials."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import uuid
from pathlib import Path

from replay_support import (
    BUNDLE,
    CORE_COMMIT,
    DATASET,
    FREEZE_SHA256,
    MEMOS_COMMIT,
    MEMOS_REPOSITORY,
    REPORT,
    REQUIREMENTS,
    SCORER,
    SOURCE_COMMIT,
    SOURCE_REPOSITORY,
    clean_environment,
    destination,
    digest,
    git_head,
    load_freeze,
    managed_directory,
    model_entries,
    node_version,
    read_json,
    verify_inputs,
    write_json,
)


def checkout(path: Path, repository: str, commit: str, sparse: list[str], env: dict) -> None:
    """Fetch only pinned files; never replace an existing nonmatching checkout."""
    if path.is_symlink():
        raise ValueError("Checkout directory must not be a symlink")
    if path.exists() and any(path.iterdir()):
        if git_head(path) != commit:
            raise ValueError("Existing checkout has a different commit: " + str(path))
        for args in (("diff", "--quiet"), ("diff", "--cached", "--quiet")):
            subprocess.run(["git", "-C", str(path), *args], env=env, check=True)
        return
    path.mkdir(parents=True, exist_ok=True)
    commands = [
        ["git", "init", "-q", str(path)],
        ["git", "-C", str(path), "remote", "add", "origin", repository],
        ["git", "-C", str(path), "sparse-checkout", "init", "--no-cone"],
        ["git", "-C", str(path), "sparse-checkout", "set", "--no-cone", *sparse],
        [
            "git",
            "-C",
            str(path),
            "fetch",
            "--depth",
            "1",
            "--filter=blob:none",
            "--no-tags",
            "origin",
            commit,
        ],
        ["git", "-C", str(path), "checkout", "--detach", "FETCH_HEAD"],
    ]
    for command in commands:
        subprocess.run(command, env=env, check=True)
    if git_head(path) != commit:
        raise ValueError("Checkout commit verification failed")


def download_models(directory: Path, freeze: dict) -> list[dict]:
    """Fetch immutable model files with streaming size/hash verification."""
    receipts = []
    for family, name, entry, url in model_entries(freeze):
        target = directory / family / name
        managed_directory(directory, Path(family) / Path(name).parent)
        if target.is_symlink():
            raise ValueError("Model target must not be a symlink")
        if not target.exists():
            descriptor, temporary_name = tempfile.mkstemp(
                prefix=target.name + ".", suffix=".download", dir=target.parent
            )
            temporary = Path(temporary_name)
            try:
                checksum = hashlib.sha256()
                size = 0
                request = urllib.request.Request(
                    url, headers={"User-Agent": "AI-Memory-Book-frozen-hybrid-replay"}
                )
                with (
                    os.fdopen(descriptor, "wb") as output,
                    urllib.request.urlopen(request, timeout=60) as response,
                ):
                    while chunk := response.read(1024 * 1024):
                        output.write(chunk)
                        checksum.update(chunk)
                        size += len(chunk)
                if size != entry["bytes"] or checksum.hexdigest() != entry["sha256"]:
                    raise ValueError("Downloaded model bytes do not match the freeze: " + name)
                # Do not overwrite an existing target if another process created it.
                os.link(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
        if target.stat().st_size != entry["bytes"] or digest(target) != entry["sha256"]:
            raise ValueError("Existing model bytes do not match the freeze: " + name)
        receipts.append(
            {
                "family": family,
                "path": name,
                "url": url,
                "bytes": target.stat().st_size,
                "sha256": digest(target),
            }
        )
    manifest = directory / "reranker/manifest.json"
    if manifest.exists():
        if read_json(manifest) != freeze["models"]["reranker"]:
            raise ValueError("Existing reranker manifest changed")
    else:
        write_json(manifest, freeze["models"]["reranker"])
    return receipts


def runtime_probe(python: Path, source: Path, freeze: dict, env: dict) -> dict:
    """Verify native code and installed package/model identities without inference."""
    probe = r"""
import hashlib, importlib.metadata, json, pathlib, platform, sqlite3, sys
import memory_book
from memory_book._text_backend import NATIVE
from memory_book.semantic import verify_model_files
f = json.load(sys.stdin)
if sys.version_info[:2] != (3, 12) or sys.flags.optimize or NATIVE is None:
    raise RuntimeError('Python 3.12, unoptimized checks and native backend required')
if memory_book.__version__ != '0.13.0':
    raise RuntimeError('Unexpected core version')
core = pathlib.Path(memory_book.__file__).resolve().parent
for name, expected in f['coreSourceHashes'].items():
    if hashlib.sha256((core / name).read_bytes()).hexdigest() != expected:
        raise RuntimeError('Loaded core file differs: ' + name)
versions = {name: importlib.metadata.version(name) for name in ('onnxruntime', 'tokenizers', 'numpy')}
if any(versions[name] != f['runtimePins'][name] for name in versions):
    raise RuntimeError('Unexpected numerical runtime')
import os
if verify_model_files(os.environ['MEMORY_BOOK_EMBEDDING_MODEL']) != f['models']['embedding']:
    raise RuntimeError('Embedding identity differs')
print(json.dumps({'python': sys.version, 'packages': versions, 'sqlite': sqlite3.sqlite_version,
                  'platform': platform.platform(), 'nativeBackendLoaded': True,
                  'loadedCore': str(core), 'memory_book': memory_book.__version__}))
"""
    return json.loads(
        subprocess.check_output(
            [str(python), "-c", probe], input=json.dumps(freeze), text=True, cwd=source, env=env
        )
    )


def main() -> None:
    """Create an isolated runtime and retain every requested fresh trial."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-dir", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument(
        "--trials", type=int, default=3, help="At least three complete trials; default: 3"
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Prepare/check inputs and runtime without inference",
    )
    args = parser.parse_args()
    if sys.version_info[:2] != (3, 12):
        parser.error("Use Python 3.12; PYTHON312 may name its executable")
    if args.trials < 3:
        parser.error("At least three complete trials are required")
    for program in ("git", "node"):
        if not shutil.which(program):
            parser.error(program + " is required")
    node = shutil.which("node")
    version = node_version(node)
    freeze = load_freeze()
    work = destination(args.work_dir or BUNDLE / "replay-work", fresh=False)
    protected = tuple(
        work / name
        for name in ("source", "core", "memos", "venv", "model-cache", "pip-cache", "temporary")
    )
    output = destination(args.output or work / "results", protected, fresh=not args.verify_only)
    if output == work or work.is_relative_to(output):
        raise ValueError("Output must not contain the runtime work directory")
    marker = work / "bootstrap-state.json"
    state = {
        "sourceCommit": SOURCE_COMMIT,
        "coreCommit": CORE_COMMIT,
        "upstreamCommit": MEMOS_COMMIT,
        "freezeSha256": FREEZE_SHA256,
    }
    if work.exists() and any(work.iterdir()) and not marker.is_file():
        raise ValueError("Nonempty work directory has no bootstrap ownership record")
    if marker.exists() and read_json(marker) != state:
        raise ValueError("Existing work directory uses different pins")
    work.mkdir(parents=True, exist_ok=True)
    if not marker.exists():
        write_json(marker, state)
    lock = work / "bootstrap.lock"
    lock.mkdir(exist_ok=False)
    try:
        env = clean_environment()
        for name in ("source", "core", "memos", "venv", "model-cache", "pip-cache", "temporary"):
            managed_directory(work, name)
        source, core, memos = (work / name for name in ("source", "core", "memos"))
        source_paths = ["/" + name for name in freeze["sourceHashes"]]
        source_paths += ["/" + str(REPORT / "hybrid-freeze.json")]
        checkout(source, SOURCE_REPOSITORY, SOURCE_COMMIT, source_paths, env)
        checkout(
            core,
            SOURCE_REPOSITORY,
            CORE_COMMIT,
            ["/src/", "/pyproject.toml", "/setup.py", "/README.md", "/LICENSE"],
            env,
        )
        checkout(
            memos, MEMOS_REPOSITORY, MEMOS_COMMIT, ["/" + str(DATASET), "/" + str(SCORER)], env
        )
        verify_inputs(source, memos, freeze)
        venv = work / "venv"
        if venv.is_symlink():
            raise ValueError("Runtime directory must not be a symlink")
        if not (venv / "bin/python").exists():
            subprocess.run([sys.executable, "-m", "venv", str(venv)], env=env, check=True)
        python = venv / "bin/python"
        env.update(clean_environment(source))
        env.update(
            MEMORY_BOOK_BUILD_NATIVE="1",
            PIP_CACHE_DIR=str(work / "pip-cache"),
            TMPDIR=str(work / "temporary"),
            CC=env.get("CC") or (shutil.which("gcc") or "cc"),
            MEMORY_BOOK_RERANK_MODEL=str(work / "model-cache/reranker"),
            MEMORY_BOOK_EMBEDDING_MODEL=str(work / "model-cache/embedding"),
            PYTHON=str(python),
        )
        (work / "temporary").mkdir(exist_ok=True)
        subprocess.run(
            [str(python), "-m", "pip", "install", str(core), *REQUIREMENTS], env=env, check=True
        )
        models = download_models(work / "model-cache", freeze)
        runtime = runtime_probe(python, source, freeze, env)
        receipt = {
            **state,
            **runtime,
            "datasetSha256": digest(memos / DATASET),
            "metricsSha256": digest(memos / SCORER),
            "sourceHashes": freeze["sourceHashes"],
            "coreSourceHashes": freeze["coreSourceHashes"],
            "modelFiles": models,
            "status": "verified_before_inference",
            "node": version,
            "executionKind": "local_reproduction",
            "orchestratorSha256": digest(Path(__file__)),
            "runId": "local-" + str(uuid.uuid4()),
            "runAttempt": "1",
        }
        if args.verify_only:
            print(
                json.dumps({"status": "preflight_only_no_inference", "receipt": receipt}, indent=2)
            )
            return
        output.parent.mkdir(parents=True, exist_ok=True)
        output.mkdir(exist_ok=False)
        trial_directories = []
        packages = subprocess.check_output(
            [str(python), "-m", "pip", "freeze", "--all"], env=env, text=True
        )
        for number in range(1, args.trials + 1):
            trial = output / f"trial-{number}"
            trial.mkdir()
            trial_receipt = {
                **receipt,
                "trial": number,
                "shard": "all",
                "conversations": list(range(10)),
                "totalShardsInThisSingleTrial": 1,
                "timingDisclosure": "Baseline latency unmeasured/null; candidate measured. Serial local replay, not hosted mixed-hardware costs.",
            }
            write_json(trial / "source-receipts.json", [trial_receipt])
            (trial / "packages.txt").write_text(packages)
            command = [
                node,
                str(source / REPORT / "replay_hybrid.mjs"),
                str(memos / DATASET),
                str(memos / SCORER),
                str(source / REPORT / "hybrid-freeze.json"),
                str(trial / "results"),
                "full",
                "shared-quality",
            ]
            with (trial / "replay.log").open("x") as log:
                subprocess.run(
                    command, cwd=source, env=env, stdout=log, stderr=subprocess.STDOUT, check=True
                )
            trial_directories.append(trial)
            print(f"Completed fresh full trial {number}/{args.trials}", flush=True)
        subprocess.run(
            [
                str(python),
                str(BUNDLE / "compare_repeats.py"),
                "--source",
                str(source),
                "--memos",
                str(memos),
                "--node",
                node,
                "--expected-runs",
                str(args.trials),
                "--output",
                str(output / "verification"),
                *map(str, trial_directories),
            ],
            env=env,
            check=True,
        )
        write_json(
            output / "reproduction-invocation.json",
            {
                **state,
                "freshInference": True,
                "trials": args.trials,
                "trialDirectories": [str(path) for path in trial_directories],
                "runtime": runtime,
                "baselineLatency": None,
            },
        )
    finally:
        lock.rmdir()


if __name__ == "__main__":
    main()
