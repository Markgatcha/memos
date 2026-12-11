"""Prepare pinned sources/assets and execute one separately recorded portable replay."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import uuid

from evidence import (
    REPOSITORY,
    digest,
    fresh_destination,
    overlap,
    require,
    verify,
)

SCIENTIFIC_COMMIT = "33b2dd402067dbedc42658830634a81fb6a18f99"
HARNESS_COMMIT = "8916d41abbe2022cbfa9bc631e580a66fbb230b9"
MEMOS_COMMIT = "aa01c7e9efddf81a2b0ab75747315ca7431a7ebc"
FULL_FREEZE_SHA256 = "5bb2a941570d6f6a914fc8b663205eebd62b43c501c1069d8350282bb201384c"
PORTABLE_FREEZE_SHA256 = (
    "39b2c2309188dc437617f9ea34c637e6674ed1b69d98240e22ee37ca16672f6e"
)
SOURCE_REPOSITORY = "https://github.com/Afloat16/AI-Memory-Book.git"
MEMOS_REPOSITORY = "https://github.com/Markgatcha/memos.git"
REPORT = Path("benchmarks/reports/round5-20261211/convomem-quality")
LEGACY = Path("benchmarks/reports/round4-20261211/convomem")
REQUIREMENTS = (
    "numpy==2.4.3",
    "onnxruntime==1.24.3",
    "tokenizers==0.22.2",
    "tiktoken==0.12.0",
)


def read(path: Path) -> dict:
    return json.loads(path.read_bytes())


def write(path: Path, value: dict) -> None:
    with path.open("x") as output:
        json.dump(value, output, indent=2)
        output.write("\n")


def clean_environment() -> dict[str, str]:
    env = os.environ.copy()
    env.pop("PYTHONHOME", None)
    env.pop("PYTHONPATH", None)
    env.update(
        PYTHONDONTWRITEBYTECODE="1",
        PYTHONOPTIMIZE="0",
        MEMORY_BOOK_TEXT_BACKEND="native",
        TOKENIZERS_PARALLELISM="false",
        ORT_DISABLE_TELEMETRY="1",
    )
    return env


def git_head(path: Path) -> str:
    return subprocess.check_output(
        ["git", "-C", str(path), "rev-parse", "HEAD"], text=True
    ).strip()


def checkout(
    path: Path, repository: str, commit: str, env: dict, sparse: list[str] | None = None
) -> None:
    require(
        not path.exists() and not path.is_symlink(), "Generated checkout must be fresh"
    )
    subprocess.run(["git", "init", "-q", str(path)], env=env, check=True)
    subprocess.run(
        ["git", "-C", str(path), "remote", "add", "origin", repository],
        env=env,
        check=True,
    )
    if sparse is not None:
        subprocess.run(
            ["git", "-C", str(path), "sparse-checkout", "init", "--no-cone"],
            env=env,
            check=True,
        )
        subprocess.run(
            ["git", "-C", str(path), "sparse-checkout", "set", "--no-cone", *sparse],
            env=env,
            check=True,
        )
    subprocess.run(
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
        env=env,
        check=True,
    )
    subprocess.run(
        ["git", "-C", str(path), "checkout", "--detach", "FETCH_HEAD"],
        env=env,
        check=True,
    )
    require(git_head(path) == commit, "Fetched checkout has the wrong commit")


def check_file(path: Path, pin: dict) -> None:
    require(
        path.is_file()
        and path.stat().st_size == pin["bytes"]
        and digest(path) == pin["sha256"],
        "Pinned file differs: " + str(path),
    )


def verify_inputs(cache: Path, parent: dict, source: Path) -> None:
    frozen = parent["inputs"]
    require(
        digest(cache / "source-manifest.json") == frozen["sourceManifestSha256"],
        "Input manifest differs",
    )
    manifest = read(cache / "source-manifest.json")
    require(
        manifest["revision"] == frozen["datasetRevision"]
        and manifest["officialCommit"] == MEMOS_COMMIT,
        "Input revisions differ",
    )
    require(len(manifest["rawFiles"]) == 6, "All six source files are required")
    for pin in manifest["rawFiles"]:
        check_file(cache / "raw" / (pin["category"] + ".json"), pin)
    for name, pin in manifest["officialFiles"].items():
        check_file(cache / "official" / name, pin)
    for name, key in (
        ("source-only.json", "sourceOnly"),
        ("evaluation-only.json", "evaluationOnly"),
    ):
        check_file(cache / name, frozen[key])
    check_file(cache / "dataset-card.md", manifest["datasetCard"])
    require(
        digest(cache / "input-preflight.json")
        == digest(source / LEGACY / "input-preflight.json"),
        "Input parity evidence differs",
    )


def model_entries(parent: dict):
    for family, identity in parent["models"].items():
        files = identity["files"]
        pairs = (
            files.items()
            if isinstance(files, dict)
            else ((pin["path"], pin) for pin in files)
        )
        for name, pin in pairs:
            url = f"https://huggingface.co/{identity['repository']}/resolve/{identity['revision']}/{pin.get('source', name)}"
            yield family, name, pin, url


def verify_models(models: Path, parent: dict) -> None:
    require(
        read(models / "reranker/manifest.json") == parent["models"]["reranker"],
        "Reranker manifest differs",
    )
    for family, name, pin, _ in model_entries(parent):
        check_file(models / family / name, pin)


def download_models(models: Path, parent: dict) -> None:
    models.mkdir(exist_ok=False)
    for family, name, pin, url in model_entries(parent):
        path = models / family / name
        path.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary = tempfile.mkstemp(prefix="model-", dir=path.parent)
        try:
            checksum = hashlib.sha256()
            size = 0
            request = urllib.request.Request(
                url, headers={"User-Agent": "AI-Memory-Book-pinned-context025-replay"}
            )
            with (
                os.fdopen(descriptor, "wb") as output,
                urllib.request.urlopen(request, timeout=60) as response,
            ):
                while block := response.read(min(1024 * 1024, pin["bytes"] + 1 - size)):
                    size += len(block)
                    require(size <= pin["bytes"], "Oversized model download")
                    output.write(block)
                    checksum.update(block)
            require(
                size == pin["bytes"] and checksum.hexdigest() == pin["sha256"],
                "Model download differs",
            )
            os.link(temporary, path)
        finally:
            Path(temporary).unlink(missing_ok=True)
    write(models / "reranker/manifest.json", parent["models"]["reranker"])
    verify_models(models, parent)


def verify_harness(harness: Path, source: Path) -> tuple[dict, dict]:
    require(
        git_head(source) == SCIENTIFIC_COMMIT and git_head(harness) == HARNESS_COMMIT,
        "Scientific and portable checkouts need their separate exact pins",
    )
    parent_path = source / REPORT / "full-freeze.json"
    portable_path = harness / REPORT / "portable/portable-freeze.json"
    require(
        digest(parent_path) == FULL_FREEZE_SHA256
        and digest(portable_path) == PORTABLE_FREEZE_SHA256,
        "Original or portable freeze differs",
    )
    parent, portable = read(parent_path), read(portable_path)
    for name, expected in portable["wrapperHashes"].items():
        path = harness / REPORT / "portable" / name
        raw = subprocess.check_output(
            [
                "git",
                "-C",
                str(harness),
                "show",
                HARNESS_COMMIT + ":" + str(path.relative_to(harness)),
            ]
        )
        require(
            digest(path) == expected and hashlib.sha256(raw).hexdigest() == expected,
            "Published portable helper differs",
        )
    for name, pin in portable["referenceFiles"].items():
        check_file(harness / REPORT / "full-regression" / name, pin)
    independent = (
        harness / REPORT.parent / "convomem-quality-full-independent-audit.json"
    )
    require(
        digest(independent) == portable["parentIndependentAuditSha256"],
        "Independent audit differs",
    )
    return parent, portable


def preflight(python: str, source: Path, harness: Path, env: dict) -> dict:
    # This calls only source/runtime hashing helpers. It does not load a model.
    program = r"""
import importlib.util, json, pathlib, sys
source, harness = map(pathlib.Path, sys.argv[1:])
path = harness / 'benchmarks/reports/round5-20261211/convomem-quality/portable/replay.py'
spec = importlib.util.spec_from_file_location('pinned_context025_portable', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
parent = module.read_parent(source)
verified = module.verify_parent_source(source, parent)
runtime, files, locations = module.capture_runtime(parent)
print(json.dumps({'status': 'PASS_WITH_ZERO_MODEL_CALLS', 'parentSourceFilesVerified': verified,
 'actualRuntime': runtime, 'runtimeFiles': files, 'runtimeLocations': locations,
 'runtimeDifferencesFromParent': module.differences_from_parent(runtime, parent)}))
"""
    return json.loads(
        subprocess.check_output(
            [python, "-B", "-c", program, str(source), str(harness)],
            text=True,
            env=env,
            cwd=harness,
        )
    )


def paths(args) -> tuple[Path, Path]:
    supplied = tuple(
        value.expanduser().resolve()
        for value in (args.source, args.harness, args.input_cache, args.model_root)
        if value is not None
    )
    if args.python:
        executable = shutil.which(args.python)
        require(executable is not None, "Requested Python is unavailable")
        executable_path = Path(executable).absolute()
        environment_root = executable_path.parent.parent
        runtime_roots = (executable_path, executable_path.resolve())
        if (environment_root / "pyvenv.cfg").is_file():
            runtime_roots += (environment_root,)
        supplied += runtime_roots
    default = Path(tempfile.gettempdir()).resolve() / (
        "ai-memory-book-context025-" + uuid.uuid4().hex
    )
    work = fresh_destination(args.work_dir or default, supplied)
    raw_output = (args.output or work / "portable-run").expanduser().absolute()
    require(
        not raw_output.exists() and not raw_output.is_symlink(),
        "Replay output must be fresh",
    )
    output = raw_output.resolve()
    require(
        not overlap(output, REPOSITORY),
        "Replay output overlaps the original artifacts checkout",
    )
    generated = tuple(
        work / name
        for name in (
            "source",
            "harness",
            "memos",
            "venv",
            "inputs",
            "models",
            "pip-cache",
            "temporary",
            "build-artifacts",
        )
    )
    require(
        not any(overlap(output, item.resolve()) for item in (*supplied, *generated)),
        "Replay output overlaps a source, input, model or runtime",
    )
    require(
        output != work and not work.is_relative_to(output),
        "Replay output cannot contain the preparation workspace",
    )
    require(raw_output == output, "Replay output contains a symlink alias")
    require(
        output.parent == work
        or (
            output.parent.is_dir()
            and output.parent.resolve() == output.parent
            and os.access(output.parent, os.W_OK | os.X_OK)
        ),
        "Replay output parent must be a writable existing directory or the new workspace",
    )
    return work, output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument(
        "--work-dir",
        type=Path,
        help="Fresh external preparation workspace; default is a new system-temp directory",
    )
    parser.add_argument(
        "--output",
        type=Path,
        help="Fresh replay result directory; default is WORK/portable-run",
    )
    parser.add_argument(
        "--prepared",
        action="store_true",
        help="Reuse explicit exact source/harness/runtime and verified caches without setup/downloads",
    )
    parser.add_argument("--source", type=Path)
    parser.add_argument("--harness", type=Path)
    parser.add_argument(
        "--python",
        help="Prepared runtime, or Python 3.12 used to create a private environment",
    )
    parser.add_argument(
        "--input-cache", type=Path, help="Reuse this existing input cache read-only"
    )
    parser.add_argument(
        "--model-root",
        type=Path,
        help="Reuse these existing exact model files read-only",
    )
    parser.add_argument(
        "--artifact",
        action="append",
        type=Path,
        default=[],
        help="Additional available build artifact to record, never modify",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Prepare and hash all sources/assets/runtime with zero model inference",
    )
    args = parser.parse_args()
    require(sys.version_info[:2] == (3, 12), "Use Python 3.12 for this bootstrap")
    require(
        not args.prepared
        or all(
            (args.source, args.harness, args.python, args.input_cache, args.model_root)
        ),
        "Prepared mode requires --source --harness --python --input-cache --model-root",
    )
    require(
        args.prepared or (args.source is None and args.harness is None),
        "Explicit checkouts require --prepared",
    )
    work, output = paths(args)
    artifact_paths = tuple(path.expanduser().resolve() for path in args.artifact)
    require(all(path.is_file() for path in artifact_paths), "Build artifact is missing")
    require(
        not any(
            overlap(work, path) or overlap(output, path) for path in artifact_paths
        ),
        "A write path overlaps a supplied build artifact",
    )
    index = verify()
    node = shutil.which("node")
    require(
        node is not None
        and subprocess.check_output([node, "--version"], text=True).startswith("v24."),
        "Node.js 24 is required",
    )
    env = clean_environment()
    work.mkdir(exist_ok=False)
    (work / "temporary").mkdir()
    env.update(TMPDIR=str(work / "temporary"), PIP_CACHE_DIR=str(work / "pip-cache"))
    source = args.source.expanduser().resolve() if args.source else work / "source"
    harness = args.harness.expanduser().resolve() if args.harness else work / "harness"
    cache = (
        args.input_cache.expanduser().resolve() if args.input_cache else work / "inputs"
    )
    models = (
        args.model_root.expanduser().resolve() if args.model_root else work / "models"
    )
    if args.prepared:
        # Retain the virtual-environment executable path, including its symlink.
        python = str(Path(shutil.which(args.python)).absolute())
    else:
        # Materialize the complete scientific closure, installed package and build
        # inputs. Unrelated historical report trees are not runtime dependencies.
        source_paths = {
            "/" + entry["path"]
            for entry in index["files"]
            if entry["source_commit"] == SCIENTIFIC_COMMIT
        }
        source_paths.update(
            "/" + name
            for name in (
                ".gitignore",
                "LICENSE",
                "MANIFEST.in",
                "README.md",
                "pyproject.toml",
                "setup.cfg",
                "setup.py",
                "src/",
                "benchmarks/__init__.py",
                "tests/__init__.py",
                str(REPORT / "publication-closure.json"),
            )
        )
        checkout(
            source, SOURCE_REPOSITORY, SCIENTIFIC_COMMIT, env, sorted(source_paths)
        )
        harness_paths = [
            "/" + str(REPORT) + "/",
            "/" + str(REPORT.parent / "convomem-quality-full-independent-audit.json"),
        ]
        checkout(harness, SOURCE_REPOSITORY, HARNESS_COMMIT, env, harness_paths)
        base_python = (
            str(Path(shutil.which(args.python)).absolute())
            if args.python
            else sys.executable
        )
        subprocess.run(
            [base_python, "-m", "venv", str(work / "venv")], env=env, check=True
        )
        python = str(work / "venv/bin/python")
        env.update(
            MEMORY_BOOK_BUILD_NATIVE="1",
            CC=env.get("CC") or shutil.which("gcc") or "cc",
        )
        with (work / "installation.log").open("x") as log:
            subprocess.run(
                [
                    python,
                    "-m",
                    "pip",
                    "install",
                    "--editable",
                    str(source),
                    *REQUIREMENTS,
                ],
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                check=True,
            )
    parent, portable = verify_harness(harness, source)
    if args.input_cache is None:
        official = read(source / LEGACY / "source-manifest.json")["officialFiles"]
        checkout(
            work / "memos",
            MEMOS_REPOSITORY,
            MEMOS_COMMIT,
            env,
            ["/" + name for name in official],
        )
        subprocess.run(
            [
                python,
                "-B",
                str(source / LEGACY / "prepare_inputs.py"),
                "--cache",
                str(cache),
                "--memos",
                str(work / "memos"),
            ],
            env=env,
            check=True,
        )
    verify_inputs(cache, parent, source)
    if args.model_root is None:
        download_models(models, parent)
    verify_models(models, parent)
    runtime = preflight(python, source, harness, env)
    files = runtime.pop("runtimeFiles")
    raw_files = json.dumps(
        files, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode()
    (work / "preflight-runtime-files.json.gz").write_bytes(
        gzip.compress(raw_files, compresslevel=9, mtime=0)
    )
    receipt = {
        "status": "PREPARED_WITH_ZERO_MODEL_CALLS",
        "scientificSourceCommit": SCIENTIFIC_COMMIT,
        "portableSourceCommit": HARNESS_COMMIT,
        "parentFreezeSha256": FULL_FREEZE_SHA256,
        "portableFreezeSha256": PORTABLE_FREEZE_SHA256,
        "evidenceFilesVerified": index["file_count"],
        "work": str(work),
        "output": str(output),
        "source": str(source),
        "harness": str(harness),
        "python": python,
        "inputCache": str(cache),
        "modelRoot": str(models),
        "runtime": runtime,
        "preflightRuntimeFilesSha256": digest(work / "preflight-runtime-files.json.gz"),
        "preparedEnvironmentReused": args.prepared,
        "freshInference": False,
        "countsTowardOriginalFrozenTrials": False,
        "originalFrozenTrialCount": 3,
    }
    write(work / "bootstrap-preflight.json", receipt)
    if args.verify_only:
        print(
            json.dumps(
                {
                    "status": receipt["status"],
                    "work": str(work),
                    "preflight": str(work / "bootstrap-preflight.json"),
                },
                indent=2,
            )
        )
        return
    command = [
        python,
        "-B",
        str(harness / REPORT / "portable/replay.py"),
        "--source-root",
        str(source),
        "--portable-freeze",
        str(harness / REPORT / "portable/portable-freeze.json"),
        "--portable-source-commit",
        HARNESS_COMMIT,
        "--source-input",
        str(cache / "source-only.json"),
        "--model-root",
        str(models),
        "--out",
        str(output),
    ]
    for artifact in artifact_paths:
        command += ["--artifact", str(artifact)]
    with (work / "replay.log").open("x") as log:
        subprocess.run(
            command, env=env, stdout=log, stderr=subprocess.STDOUT, check=True
        )
    validator = [
        node,
        str(harness / REPORT / "portable/validate.mjs"),
        str(source),
        str(cache),
        str(models),
        str(harness / REPORT / "portable/portable-freeze.json"),
        str(harness / REPORT / "full-regression"),
        str(output),
        python,
    ]
    with (work / "validation.log").open("x") as log:
        subprocess.run(
            validator, env=env, stdout=log, stderr=subprocess.STDOUT, check=True
        )
    audit = read(output / "portable-audit.json")
    write(
        work / "bootstrap-complete.json",
        {
            "status": audit["status"],
            "portableAuditSha256": digest(output / "portable-audit.json"),
            "output": str(output),
            "freshInference": True,
            "countsTowardOriginalFrozenTrials": False,
            "orderedRankingParityAcrossAllThree": audit[
                "orderedRankingParityAcrossAllThree"
            ],
            "officialQualityParityAcrossAllThree": audit[
                "officialQualityParityAcrossAllThree"
            ],
        },
    )
    print(
        json.dumps(
            {
                "status": audit["status"],
                "output": str(output),
                "originalFrozenTrialCount": 3,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
