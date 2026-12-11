"""Prepare pinned ConvoMem inputs and replay unchanged native/hybrid protocols."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

from convomem_support import (
    BUNDLE,
    CORE_COMMIT,
    FREEZES,
    MEMOS_COMMIT,
    REPORT,
    SOURCE_COMMIT,
    closure,
    destination,
    digest,
    execution_freeze,
    make_mirror,
    original_freezes,
    require,
    runtime_probe,
    setup,
    support,
    verify_inputs,
    verify_models,
    verify_source,
)


def run_trial(
    directory: Path, variant: str, trial: int, python: str, cache: Path, model_root: Path, env: dict
) -> None:
    """Preserve a new worker process and every attempted result, including failures."""
    worker = "native_worker.py" if variant == "native" else "transfer_worker.py"
    command = [
        python,
        str(directory / worker),
        "--source-input",
        str(cache / "source-only.json"),
        "--freeze",
        str(directory / "freeze.json"),
        "--trial",
        str(trial),
        "--out",
        str(directory / f"trial-{trial}"),
    ]
    if variant == "hybrid":
        command += ["--model-root", str(model_root)]
    with (directory / f"execution-trial-{trial}.log").open("x") as log:
        subprocess.run(command, env=env, stdout=log, stderr=subprocess.STDOUT, check=True)
    if variant == "hybrid":
        subprocess.run(
            ["node", str(directory / "audit_and_score.mjs"), str(cache), str(trial)],
            env=env,
            check=True,
        )


def main() -> None:
    """Create explicit local execution bindings before any source-only query."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--route", choices=("native", "hybrid", "all"), default="all")
    parser.add_argument("--work-dir", type=Path)
    parser.add_argument(
        "--output", type=Path, help="Fresh output; generated mirrors retain frozen relative paths"
    )
    parser.add_argument(
        "--input-cache", type=Path, help="Read-only reuse of already verified complete inputs"
    )
    parser.add_argument(
        "--model-root",
        type=Path,
        help="Read-only reuse of both already verified local model families",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Prepare/verify inputs and local binary binding; execute zero queries",
    )
    parser.add_argument(
        "--prepared",
        action="store_true",
        help="Use explicit pinned source/runtime instead of setup/downloads",
    )
    parser.add_argument("--source", type=Path)
    parser.add_argument("--memos", type=Path)
    parser.add_argument("--python", default=sys.executable)
    args = parser.parse_args()
    require(sys.version_info[:2] == (3, 12), "Use Python 3.12")
    support.node_version("node")
    freezes = original_freezes()
    require(
        not args.prepared or (args.source and args.memos and args.input_cache),
        "Prepared mode requires --source, --memos and --input-cache",
    )
    require(
        args.prepared or (args.source is None and args.memos is None),
        "Explicit source/input checkouts require --prepared",
    )
    work = destination(args.work_dir or BUNDLE / "replay-work", fresh=False)
    for provided in (args.source, args.memos, args.input_cache, args.model_root):
        if provided is not None:
            require(
                work != provided.resolve() and not work.is_relative_to(provided.resolve()),
                "Work directory must not be inside a read-only input/source/model path",
            )
    source = args.source.resolve() if args.source else work / "source"
    memos = args.memos.resolve() if args.memos else work / "memos"
    cache = args.input_cache.resolve() if args.input_cache else work / "inputs"
    models = args.model_root.resolve() if args.model_root else work / "model-cache"
    neural = args.route != "native"
    require(
        not (args.prepared and neural) or args.model_root is not None,
        "Prepared hybrid mode requires --model-root; it will not write to that cache",
    )
    generated = tuple(
        work / name
        for name in (
            "source",
            "core",
            "memos",
            "venv",
            "inputs",
            "model-cache",
            "pip-cache",
            "temporary",
        )
    )
    output = destination(
        args.output or work / ("preflight-" + uuid.uuid4().hex if args.verify_only else "results"),
        (*generated, source, memos, cache, models),
    )
    require(
        output != work and not work.is_relative_to(output),
        "Output must not contain the runtime work directory",
    )
    state = {
        "sourceCommit": SOURCE_COMMIT,
        "coreCommit": CORE_COMMIT,
        "upstreamCommit": MEMOS_COMMIT,
        "originalFreezeSha256": FREEZES,
    }
    marker = work / "bootstrap-state.json"
    require(
        not work.exists() or not any(work.iterdir()) or marker.is_file(),
        "Nonempty work directory has no bootstrap ownership record",
    )
    require(
        not marker.exists() or support.read_json(marker) == state,
        "Existing work uses different pins",
    )
    work.mkdir(parents=True, exist_ok=True)
    if not marker.exists():
        support.write_json(marker, state)
    lock = work / "bootstrap.lock"
    lock.mkdir(exist_ok=False)
    try:
        env = support.clean_environment()
        if not args.prepared:
            for name in ("source", "core", "memos", "venv", "pip-cache", "temporary"):
                support.managed_directory(work, name)
            setup.checkout(
                source,
                support.SOURCE_REPOSITORY,
                SOURCE_COMMIT,
                ["/" + name for name in closure(freezes)],
                env,
            )
            core = work / "core"
            setup.checkout(
                core,
                support.SOURCE_REPOSITORY,
                CORE_COMMIT,
                ["/src/", "/pyproject.toml", "/setup.py", "/README.md", "/LICENSE"],
                env,
            )
            manifest = support.read_json(BUNDLE / "source-manifest.json")
            setup.checkout(
                memos,
                support.MEMOS_REPOSITORY,
                MEMOS_COMMIT,
                ["/" + name for name in manifest["officialFiles"]],
                env,
            )
            venv = work / "venv"
            if not (venv / "bin/python").exists():
                subprocess.run([sys.executable, "-m", "venv", str(venv)], env=env, check=True)
            python = str(venv / "bin/python")
            env.update(
                MEMORY_BOOK_BUILD_NATIVE="1",
                CC=env.get("CC") or (shutil.which("gcc") or "cc"),
                PIP_CACHE_DIR=str(work / "pip-cache"),
                TMPDIR=str(work / "temporary"),
            )
            requirements = list(support.REQUIREMENTS) if neural else []
            subprocess.run(
                [python, "-m", "pip", "install", str(core), *requirements], env=env, check=True
            )
        else:
            executable = shutil.which(args.python)
            require(executable is not None, "Prepared Python executable was not found")
            python = str(Path(executable).absolute())
        verify_source(source, freezes)
        env.update(support.clean_environment(source))
        if args.input_cache is None:
            for relative in (
                "inputs",
                "inputs/raw",
                "inputs/selected",
                "inputs/official/scripts/lib",
                "inputs/official/docs/artifacts",
            ):
                support.managed_directory(work, relative)
            subprocess.run(
                [
                    python,
                    str(source / REPORT / "prepare_inputs.py"),
                    "--cache",
                    str(cache),
                    "--memos",
                    str(memos),
                ],
                env=env,
                check=True,
            )
        manifest = verify_inputs(cache, freezes)
        if neural:
            if args.model_root is None:
                support.managed_directory(work, "model-cache")
                setup.download_models(models, freezes["hybrid"])
            verify_models(models, freezes["hybrid"])
        runtime = runtime_probe(python, source, freezes, neural, env)
        output.parent.mkdir(parents=True, exist_ok=True)
        output.mkdir(exist_ok=False)
        routes = ["native", "hybrid"] if args.route == "all" else [args.route]
        directories, bindings = {}, {}
        for variant in routes:
            local = execution_freeze(freezes[variant], variant, runtime)
            directory = make_mirror(source, output / variant, freezes[variant], variant, local)
            directories[variant] = directory
            bindings[variant] = {
                "originalFreezeSha256": FREEZES[variant],
                "localExecutionFreezeSha256": digest(directory / "freeze.json"),
                "originalNativeBinarySha256": freezes[variant]["runtime"]["nativeBinarySha256"],
                "actualNativeBinarySha256": runtime["nativeBinarySha256"],
                "directory": str(directory),
            }
        provenance = {
            **state,
            "runtime": runtime,
            "bindings": bindings,
            "status": "preflight only; no queries"
            if args.verify_only
            else "local execution bindings created before queries",
            "preparedRuntimeReused": args.prepared,
            "inputCache": str(cache),
            "sourceManifestSha256": digest(cache / "source-manifest.json"),
            "datasetRevision": manifest["revision"],
            "freshInferenceCompleted": False,
            "hybridGateReference": "Preserved archived native baseline; fresh native replays do not replace or rewrite that reference",
        }
        support.write_json(output / "execution-provenance.json", provenance)
        if args.verify_only:
            print(json.dumps(provenance, indent=2))
            return
        for variant, directory in directories.items():
            worker_env = support.clean_environment(output / variant)
            worker_env["PYTHON"] = python
            if variant == "native":
                for trial in (1, 2, 3):
                    run_trial(directory, variant, trial, python, cache, models, worker_env)
                subprocess.run(
                    ["node", str(directory / "score_runs.mjs"), str(cache), str(directory)],
                    env=worker_env,
                    check=True,
                )
            else:
                run_trial(directory, variant, 1, python, cache, models, worker_env)
                first = support.read_json(directory / "trial-1/audit.json")
                if first["nativeNonRegression"]:
                    for trial in (2, 3):
                        run_trial(directory, variant, trial, python, cache, models, worker_env)
                subprocess.run(
                    ["node", str(directory / "audit_and_score.mjs"), str(cache), "summary"],
                    env=worker_env,
                    check=True,
                )
        support.write_json(
            output / "reproduction-complete.json",
            {
                "status": "Requested frozen protocols completed; every attempt retained",
                "bindings": bindings,
                "freshInferenceCompleted": True,
                "routes": {
                    variant: support.read_json(directory / "summary.json")
                    for variant, directory in directories.items()
                },
                "note": "Hybrid follows its original first-trial gate. A failed first trial is retained alone and has no three-trial headline. No parameter or candidate search is performed.",
            },
        )
    finally:
        lock.rmdir()


if __name__ == "__main__":
    main()
