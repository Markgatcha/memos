"""Startup against a store file that is not in the OS file cache (Windows).

Usage: python -I scripts/bench_cold_db.py <exe> [<exe> ...] <db> [runs]

Before every launch the store is copied with `xcopy /J` (unbuffered I/O), so
the copy's pages are not in the standby cache and the app's first queries hit
the disk; the executables themselves stay warm. Exes are interleaved. Reports
medians of first_frame_ms, first_list_page_ms and time to content
(the later of the two).
"""

import json
import os
import shutil
import statistics
import subprocess
import sys
import tempfile


def main():
    args = sys.argv[1:]
    runs = int(args.pop()) if args and args[-1].isdigit() else 8
    *exes, db = args
    scratch = tempfile.mkdtemp(prefix="memos-colddb-")
    env = dict(os.environ, MEMOS_DESKTOP_HOME=scratch, MEMOS_NO_CRASH_DIALOG="1")
    env.pop("MEMOS_DESKTOP_SENTRY_DSN", None)
    report = os.path.join(scratch, "startup.json")
    results = {e: [] for e in exes}
    try:
        for exe in exes:  # warm the executables themselves
            subprocess.run(
                [exe, "--db", db, "--smoke-exit-after-first-frame"],
                env=env,
                capture_output=True,
                check=True,
                timeout=120,
            )
        for i in range(runs):
            for j, exe in enumerate(exes):
                copy_dir = os.path.join(scratch, f"c{i}-{j}")
                os.makedirs(copy_dir)
                subprocess.run(
                    ["xcopy", "/J", "/Q", "/Y", db, copy_dir + "\\"],
                    capture_output=True,
                    check=True,
                )
                cold_db = os.path.join(copy_dir, os.path.basename(db))
                subprocess.run(
                    [
                        exe,
                        "--db",
                        cold_db,
                        "--smoke-exit-after-first-frame",
                        "--startup-report",
                        report,
                    ],
                    env=env,
                    capture_output=True,
                    check=True,
                    timeout=120,
                )
                with open(report, encoding="utf-8") as f:
                    d = json.load(f)
                ff, fl = d["first_frame_ms"], d["first_list_page_ms"]
                results[exe].append((ff, fl, max(ff, fl)))
                shutil.rmtree(copy_dir, ignore_errors=True)
        for exe in exes:
            name = os.path.splitext(os.path.basename(exe))[0]
            med = [statistics.median(r[k] for r in results[exe]) for k in range(3)]
            print(
                f"{name}: cold-db median (n={runs}) first_frame_ms={med[0]:.1f} "
                f"first_list_page_ms={med[1]:.1f} content_ms={med[2]:.1f}"
            )
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


if __name__ == "__main__":
    main()
