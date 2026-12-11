#!/usr/bin/env python3
"""Exercise real lossless restoration and no-clobber boundaries, with zero queries."""

from __future__ import annotations

import argparse
import copy
import hashlib
import importlib.util
import io
import json
import os
import shlex
import shutil
import stat
import subprocess
import sys
import tarfile
from pathlib import Path

sys.dont_write_bytecode = True
PACKAGE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("evidence_restore", PACKAGE / "restore.py")
restore = importlib.util.module_from_spec(spec)
spec.loader.exec_module(restore)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--original-checkout", required=True, type=Path)
    parser.add_argument("--work-dir", required=True, type=Path)
    parser.add_argument(
        "--lme-python",
        type=Path,
        help="Optional installed pinned native runtime for zero-query prepared replay verification",
    )
    args = parser.parse_args()
    work = restore.new_destination(args.work_dir, (args.original_checkout.resolve(),))
    work.mkdir()
    index = restore.load_index()
    checks = []

    def passed(name: str, **details) -> None:
        checks.append({"name": name, "passed": True, **details})

    def rejected(name: str, function, untouched: Path | None = None) -> None:
        try:
            function()
        except (ValueError, OSError, tarfile.TarError) as error:
            if untouched is not None:
                restore.require(
                    not untouched.exists() and not untouched.is_symlink(),
                    "Rejected output was created",
                )
            passed(name, error_type=type(error).__name__, reason=str(error))
        else:
            raise RuntimeError("Unsafe operation was accepted: " + name)

    restored = work / "restored"
    receipt = restore.restore(index, restored)
    restore.verify_restored(index, restored)
    for entry in index["files"]:
        expected = subprocess.check_output(
            ["git", "-C", str(args.original_checkout), "cat-file", "blob", entry["git_blob"]]
        )
        actual = (restored / entry["path"]).read_bytes()
        restore.require(
            actual == expected, "Restored bytes differ from original Git object: " + entry["path"]
        )
    passed(
        "all 399 original files equal their committed Git blobs",
        files=399,
        bytes=receipt["restored_bytes"],
    )

    marker = restored / "keep-existing-marker"
    marker.write_text("unchanged")
    rejected("existing destination preserved", lambda: restore.restore(index, restored))
    restore.require(marker.read_text() == "unchanged", "Existing marker changed")
    marker.unlink()
    inside = restore.REPOSITORY / "forbidden-restoration-output"
    rejected("output inside source checkout", lambda: restore.restore(index, inside), inside)
    alias = work / "source-alias"
    alias.symlink_to(restore.REPOSITORY, target_is_directory=True)
    rejected("symlinked output parent", lambda: restore.restore(index, alias / "forbidden-output"))
    dangling = work / "dangling-destination"
    dangling.symlink_to(work / "missing")
    rejected("dangling output symlink", lambda: restore.restore(index, dangling))
    for option in ("--source", "--input-cache", "--model-root"):
        protected = work / ("readonly-" + option.removeprefix("--"))
        protected.mkdir()
        output = protected / "not-created"
        rejected(
            "output aliases " + option,
            lambda output=output, option=option, protected=protected: restore.restore(
                index, output, restore.protected_arguments([option, str(protected)])
            ),
            output,
        )
        restore.require(not list(protected.iterdir()), "Read-only input was changed")

    fixture_entries = {
        "ai-memory-book/example.txt": {
            "path": "ai-memory-book/example.txt",
            "bytes": 3,
            "sha256": hashlib.sha256(b"abc").hexdigest(),
            "mode": "100644",
        }
    }

    def fixture(name: str, members: list[tuple[str, bytes, bytes]]) -> Path:
        path = work / (name + ".tar.gz")
        with tarfile.open(path, "w:gz") as archive:
            for member_name, data, kind in members:
                member = tarfile.TarInfo(member_name)
                member.mode = 0o644
                member.type = kind
                member.size = len(data) if kind == tarfile.REGTYPE else 0
                member.linkname = "../outside" if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE) else ""
                archive.addfile(member, io.BytesIO(data) if kind == tarfile.REGTYPE else None)
        return path

    expected_name = next(iter(fixture_entries))
    rejected(
        "archive traversal",
        lambda: restore.walk_archive(
            fixture("traversal", [("../outside", b"abc", tarfile.REGTYPE)]), fixture_entries
        ),
    )
    rejected(
        "archive symlink",
        lambda: restore.walk_archive(
            fixture("symlink", [(expected_name, b"", tarfile.SYMTYPE)]), fixture_entries
        ),
    )
    rejected(
        "archive hardlink",
        lambda: restore.walk_archive(
            fixture("hardlink", [(expected_name, b"", tarfile.LNKTYPE)]), fixture_entries
        ),
    )
    rejected(
        "duplicate archive member",
        lambda: restore.walk_archive(
            fixture("duplicate", [(expected_name, b"abc", tarfile.REGTYPE)] * 2), fixture_entries
        ),
    )
    rejected(
        "missing archive member",
        lambda: restore.walk_archive(fixture("missing", []), fixture_entries),
    )
    rejected(
        "archive content corruption",
        lambda: restore.walk_archive(
            fixture("content", [(expected_name, b"abd", tarfile.REGTYPE)]), fixture_entries
        ),
    )
    invalid = copy.deepcopy(index)
    invalid["files"][1]["path"] = invalid["files"][0]["path"] + "/child"
    rejected("file and directory collision in inventory", lambda: restore.validate_index(invalid))

    corrupted = work / "corrupt-clone" / "benchmarks" / "leaderboard" / "artifacts"
    shutil.copytree(restore.ARTIFACTS, corrupted)
    archive = corrupted / index["archives"][0]["path"]
    raw = bytearray(archive.read_bytes())
    raw[-1] ^= 1
    archive.write_bytes(raw)
    bad_output = work / "corrupt-output"
    command = [
        sys.executable,
        "-B",
        str(corrupted / "ai-memory-book-evidence" / "restore.py"),
        "--destination",
        str(bad_output),
    ]
    process = subprocess.run(command, capture_output=True, text=True, check=False)
    restore.require(
        process.returncode != 0 and not bad_output.exists(),
        "Corrupt payload reached output creation",
    )
    passed("corrupt real payload rejected before any output", returncode=process.returncode)

    caller = work / "caller with spaces"
    caller.mkdir()
    restore_parent = work / "wrapper snapshots"
    restore_parent.mkdir()
    env = dict(
        os.environ,
        AI_MEMORY_BOOK_RESTORE_PARENT=str(restore_parent),
        AI_MEMORY_BOOK_RESTORE_ONLY="1",
        AI_MEMORY_BOOK_RESTORE_PYTHON=sys.executable,
        PYTHON312=sys.executable,
        PYTHONDONTWRITEBYTECODE="1",
    )
    forwarded = [
        "--route",
        "hybrid",
        "--prepared",
        "--source",
        "relative source with spaces",
        "--output",
        "relative results with spaces",
    ]
    wrapper = restore.ARTIFACTS / "ai-memory-book-convomem" / "reproduce.sh"
    alias_wrapper = work / "symlink-launcher.sh"
    alias_wrapper.symlink_to(wrapper)
    for name, entrypoint in (("direct", wrapper), ("symlink", alias_wrapper)):
        process = subprocess.run(
            ["bash", str(entrypoint), *forwarded],
            cwd=caller,
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        data = json.loads(process.stdout)
        restore.require(
            data["launch_command"][2:] == forwarded and data["launch_cwd"] == str(caller),
            "Wrapper changed argv or cwd",
        )
        restore.require(
            data["launch_skipped_for_packaging_check"] and not data["fresh_inference"],
            "Packaging-only mode mislabeled",
        )
        restore.verify_restored(index, Path(data["destination"]))
        passed(name + " wrapper preserves arguments, cwd and all sibling bundles", receipt=data)

    env.pop("AI_MEMORY_BOOK_RESTORE_ONLY")
    process = subprocess.run(
        ["bash", str(wrapper), "--help"],
        cwd=caller,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    restore.require(
        "--route" in process.stdout and "--verify-only" in process.stdout,
        "Original bootstrap was not launched",
    )
    passed(
        "actual original ConvoMem bootstrap --help loads pinned sibling helpers",
        returncode=process.returncode,
        no_benchmark_queries=True,
    )
    # Public entrypoints must retain the committed original executable modes.
    for entry in index["files"]:
        if Path(entry["path"]).name in ("reproduce.sh", "replay.sh"):
            actual_mode = stat.S_IMODE((restore.ARTIFACTS / entry["path"]).stat().st_mode)
            restore.require(
                actual_mode == int(entry["mode"], 8) & 0o777,
                "Public launcher mode changed: " + entry["path"],
            )
    packaging_env = dict(env, AI_MEMORY_BOOK_RESTORE_ONLY="1")
    neural = restore.ARTIFACTS / "ai-memory-book-neural-dialogue" / "reproduce.sh"
    process = subprocess.run(
        [str(neural), "--help"],
        cwd=caller,
        env=packaging_env,
        capture_output=True,
        text=True,
        check=True,
    )
    restore.require(
        json.loads(process.stdout)["launch_skipped_for_packaging_check"],
        "Direct executable wrapper did not reach restoration",
    )
    passed("all public launcher modes preserved, including direct neural execution")

    replay = restore.ARTIFACTS / "ai-memory-book-longmemeval-s" / "replay.sh"
    replay_args = ["relative prepared output with spaces"]
    process = subprocess.run(
        ["bash", str(replay), *replay_args],
        cwd=caller,
        env=packaging_env,
        capture_output=True,
        text=True,
        check=True,
    )
    prepared = json.loads(process.stdout)
    restore.require(
        prepared["launch_command"][2:] == replay_args
        and prepared["launch_cwd"] == str(caller)
        and Path(prepared["launch_command"][1]).name == "replay.sh",
        "Prepared replay did not forward its original entrypoint/argv/cwd",
    )
    restore.verify_restored(index, Path(prepared["destination"]))
    passed(
        "prepared LongMemEval-S replay restores exact originals and preserves argv/cwd",
        receipt=prepared,
    )

    guard_parent = work / "write guard snapshots"
    guard_parent.mkdir()
    guard_env = dict(packaging_env, AI_MEMORY_BOOK_RESTORE_PARENT=str(guard_parent))

    def rejects_checkout_write(
        entrypoint: Path, arguments: list[str], cwd: Path, output: Path
    ) -> dict:
        restore.require(
            not output.exists() and not output.is_symlink(), "Guard fixture already exists"
        )
        process = subprocess.run(
            ["bash", str(entrypoint), *arguments],
            cwd=cwd,
            env=guard_env,
            capture_output=True,
            text=True,
            check=False,
        )
        restore.require(
            process.returncode != 0
            and "overlaps checked-out reference artifacts" in process.stderr
            and not output.exists()
            and not output.is_symlink()
            and not list(guard_parent.iterdir()),
            "A reference write was not rejected before all restoration/output",
        )
        return {
            "entrypoint": str(entrypoint),
            "arguments": arguments,
            "caller_cwd": str(cwd),
            "returncode": process.returncode,
            "restored_snapshots": 0,
            "new_output_created": False,
        }

    original_lme = replay.parent
    forbidden_relative = original_lme / "packaging-guard-output-must-not-exist"
    detail = rejects_checkout_write(
        replay, [forbidden_relative.name], original_lme, forbidden_relative
    )
    passed(
        "prepared replay rejects output under original checkout before any restore/write", **detail
    )
    lme_alias = work / "original LME alias"
    lme_alias.symlink_to(original_lme, target_is_directory=True)
    detail = rejects_checkout_write(
        replay, [str(lme_alias / forbidden_relative.name)], caller, forbidden_relative
    )
    passed("prepared replay rejects original checkout symlink output with zero snapshots", **detail)
    positional = []
    for bundle in ("ai-memory-book", "ai-memory-book-longmemeval-s"):
        entrypoint = restore.ARTIFACTS / bundle / "reproduce.sh"
        output = entrypoint.parent / "packaging-guard-output-must-not-exist"
        positional.append(rejects_checkout_write(entrypoint, [str(output)], caller, output))
    passed(
        "other positional reproduction outputs retain original checkout isolation", cases=positional
    )
    named = []
    for bundle in (
        "ai-memory-book-neural-dialogue",
        "ai-memory-book-hybrid-dialogue",
        "ai-memory-book-convomem",
    ):
        entrypoint = restore.ARTIFACTS / bundle / "reproduce.sh"
        output = entrypoint.parent / "packaging-guard-output-must-not-exist"
        for option, abbreviated in (("--output", "--out"), ("--work-dir", "--work-d")):
            for arguments in (
                [option, str(output)],
                [option + "=" + str(output)],
                [abbreviated, str(output)],
            ):
                named.append(rejects_checkout_write(entrypoint, arguments, caller, output))
    passed(
        "all named write arguments reject checkout writes, including equals/abbreviations",
        cases=named,
    )
    read_arguments = [
        "--source",
        str(restore.ARTIFACTS / "ai-memory-book-neural-dialogue"),
        "--input-cache",
        str(restore.ARTIFACTS / "ai-memory-book"),
        "--model-root",
        str(restore.ARTIFACTS / "ai-memory-book-neural-dialogue/models"),
        "--work-dir",
        str(work / "external requested work"),
        "--output",
        str(work / "external requested output"),
    ]
    process = subprocess.run(
        ["bash", str(wrapper), *read_arguments],
        cwd=caller,
        env=packaging_env,
        capture_output=True,
        text=True,
        check=True,
    )
    read_receipt = json.loads(process.stdout)
    restore.require(
        read_receipt["launch_command"][2:] == read_arguments,
        "Read-only source/cache/model paths were treated as writes",
    )
    passed(
        "read-only checkout inputs remain allowed with fresh external work/output",
        receipt=read_receipt,
    )

    # Prepared replay must work when LME_PYTHON is the only usable Python command.
    selectors = work / "python selectors"
    selectors.mkdir()
    empty_path = selectors / "no system python"
    empty_path.mkdir()
    bash = shutil.which("bash")
    restore.require(bash is not None, "Bash is required by the original launcher")

    def interpreter_selector(name: str) -> tuple[Path, Path]:
        executable = selectors / (name + " python")
        log = selectors / (name + " calls.log")
        executable.write_text(
            "#!/bin/sh\n"
            + "printf '%s\\n' \"$1\" >> "
            + shlex.quote(str(log))
            + "\n"
            + "exec "
            + shlex.quote(sys.executable)
            + ' "$@"\n'
        )
        executable.chmod(0o755)
        return executable, log

    lme_python, lme_log = interpreter_selector("prepared")
    only_lme_env = dict(packaging_env, LME_PYTHON=str(lme_python), PATH=str(empty_path))
    only_lme_env.pop("AI_MEMORY_BOOK_RESTORE_PYTHON")
    only_lme_env.pop("PYTHON312", None)
    process = subprocess.run(
        [bash, str(replay), *replay_args],
        cwd=caller,
        env=only_lme_env,
        capture_output=True,
        text=True,
        check=True,
    )
    lme_calls = lme_log.read_text().splitlines()
    restore.require(
        any(value.endswith("/ai-memory-book-evidence/restore.py") for value in lme_calls),
        "Prepared LME_PYTHON was not used for restoration",
    )
    passed(
        "prepared replay selects LME_PYTHON with no usable default python3",
        interpreter_calls=lme_calls,
        receipt=json.loads(process.stdout),
    )
    override_python, override_log = interpreter_selector("explicit override")
    override_env = dict(only_lme_env, AI_MEMORY_BOOK_RESTORE_PYTHON=str(override_python))
    process = subprocess.run(
        [bash, str(replay), *replay_args],
        cwd=caller,
        env=override_env,
        capture_output=True,
        text=True,
        check=True,
    )
    override_calls = override_log.read_text().splitlines()
    restore.require(
        any(value.endswith("/ai-memory-book-evidence/restore.py") for value in override_calls)
        and lme_log.read_text().splitlines() == lme_calls,
        "Explicit restoration interpreter did not take precedence",
    )
    passed(
        "explicit restoration interpreter overrides prepared LME_PYTHON",
        interpreter_calls=override_calls,
        receipt=json.loads(process.stdout),
    )

    if args.lme_python is not None:
        prepared_output = work / "prepared verified output"
        missing_data = work / "deliberately-absent-input.json.gz"
        native_env = dict(
            env,
            LME_PYTHON=str(args.lme_python.expanduser().absolute()),
            LME_DATA_FILE=str(missing_data),
        )
        process = subprocess.run(
            ["bash", str(replay), str(prepared_output)],
            cwd=caller,
            env=native_env,
            capture_output=True,
            text=True,
            check=False,
        )
        runtime_file = prepared_output / "runtime-verification.json"
        restore.require(
            runtime_file.is_file(),
            "Prepared replay did not verify its runtime: " + process.stderr[-2000:],
        )
        runtime = json.loads(runtime_file.read_text())
        restore.require(
            runtime["verifiedPortableCoreSourceFiles"] == 32 and bool(runtime["nativeModule"]),
            "Prepared native source gate failed",
        )
        restore.require(
            process.returncode != 0
            and str(missing_data) in process.stderr
            and "FileNotFoundError" in process.stderr
            and not list(prepared_output.glob("full-*.jsonl.gz")),
            "Prepared source verification did not stop before input/inference",
        )
        passed(
            "actual prepared replay verifies all frozen harness and 32 native core sources",
            runtime=runtime,
            deliberately_missing_input=str(missing_data),
            expected_stop_before_queries=True,
            returncode=process.returncode,
        )

    # A checkout may be writable although its parent rejects new sibling directories.
    readonly_parent = work / "readonly checkout parent"
    readonly_artifacts = readonly_parent / "clone" / "benchmarks" / "leaderboard" / "artifacts"
    shutil.copytree(restore.ARTIFACTS, readonly_artifacts)
    readonly_wrapper = readonly_artifacts / "ai-memory-book-convomem" / "reproduce.sh"
    fallback_parent = work / "writable temp root"
    fallback_parent.mkdir()
    fallback_env = dict(packaging_env, TMPDIR=str(fallback_parent))
    fallback_env.pop("AI_MEMORY_BOOK_RESTORE_PARENT")
    requested_output = work / "requested writable work"
    readonly_parent.chmod(0o555)
    try:
        restore.require(
            not os.access(readonly_parent, os.W_OK),
            "The test process can bypass the read-only parent",
        )
        process = subprocess.run(
            ["bash", str(readonly_wrapper), "--work-dir", str(requested_output)],
            cwd=caller,
            env=fallback_env,
            capture_output=True,
            text=True,
            check=True,
        )
        fallback = json.loads(process.stdout)
        restore.require(
            Path(fallback["destination"]).parent == fallback_parent
            and fallback["launch_command"][2:] == ["--work-dir", str(requested_output)]
            and not requested_output.exists(),
            "Default fallback changed requested output",
        )
        restore.verify_restored(index, Path(fallback["destination"]))
        passed(
            "read-only checkout parent falls back outside source and requested output",
            receipt=fallback,
        )
        explicit_env = dict(fallback_env, AI_MEMORY_BOOK_RESTORE_PARENT=str(readonly_parent))
        process = subprocess.run(
            ["bash", str(readonly_wrapper), "--help"],
            cwd=caller,
            env=explicit_env,
            capture_output=True,
            text=True,
            check=False,
        )
        restore.require(
            process.returncode != 0 and "must be writable" in process.stderr,
            "Explicit parent was silently replaced",
        )
        passed("unwritable explicit parent fails without silently choosing another destination")
        aliased_env = dict(fallback_env, TMPDIR=str(readonly_parent / "clone"))
        process = subprocess.run(
            ["bash", str(readonly_wrapper), "--help"],
            cwd=caller,
            env=aliased_env,
            capture_output=True,
            text=True,
            check=False,
        )
        restore.require(
            process.returncode != 0
            and "overlaps the source checkout" in process.stderr
            and not list((readonly_parent / "clone").glob("ai-memory-book-restored-*")),
            "Fallback bypassed source isolation",
        )
        passed("temporary fallback inside source checkout is rejected before snapshot creation")
    finally:
        readonly_parent.chmod(0o755)
    restore.verify_sources(index)
    passed("original compact artifacts remain unchanged after all controls")
    report = {
        "status": "PASS",
        "fresh_inference": False,
        "source_commit": restore.SOURCE_COMMIT,
        "index_sha256": restore.INDEX_SHA256,
        "checks": checks,
        "passed": len(checks),
        "original_files": 399,
        "original_bytes": receipt["restored_bytes"],
    }
    (work / "packaging-verification.json").write_text(json.dumps(report, indent=2) + "\n")
    print(
        json.dumps(
            {
                "status": "PASS",
                "passed": len(checks),
                "fresh_inference": False,
                "report": str(work / "packaging-verification.json"),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
