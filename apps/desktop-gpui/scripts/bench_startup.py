"""Time memos-desktop startup and idle memory on a fixed store (Windows).

Usage: python -I scripts/bench_startup.py <exe> [<exe> ...] <db> [warm_runs]

Each launch uses `--smoke-exit-after-first-frame --startup-report`, so the app
quits once the first frame is painted and the first list page has loaded. The
first launch copies the exe to a fresh path (no prefetch trace, and on a
default Windows install a first-execution antivirus scan) and is reported as
"first"; after one untimed launch of `exe` itself the rest are "warm". Idle
memory is read ~8 s after a normal launch with onboarding already completed.
MEMOS_DESKTOP_HOME points at a throwaway directory for settings and logs.
Use only a synthetic store. The profiler never needs a personal database.
"""

import ctypes
import ctypes.wintypes as wt
import json
import os
import shutil
import statistics
import subprocess
import sys
import tempfile
import time


class PMC(ctypes.Structure):
    _fields_ = [
        ("cb", wt.DWORD),
        ("PageFaultCount", wt.DWORD),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
        ("PrivateUsage", ctypes.c_size_t),
    ]


def memory_mb(pid):
    k32 = ctypes.windll.kernel32
    h = k32.OpenProcess(0x0410, False, pid)  # QUERY_INFORMATION | VM_READ
    if not h:
        return None
    try:
        pmc = PMC()
        pmc.cb = ctypes.sizeof(PMC)
        if not k32.K32GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
            return None
        mb = 1024 * 1024
        return pmc.WorkingSetSize / mb, pmc.PrivateUsage / mb
    finally:
        k32.CloseHandle(h)


def launch(exe, db, env, report):
    # Never attribute a previous launch's timeline to this executable.
    if os.path.exists(report):
        os.unlink(report)
    t0 = time.perf_counter()
    subprocess.run(
        [exe, "--db", db, "--smoke-exit-after-first-frame", "--startup-report", report],
        env=env,
        check=True,
        timeout=120,
    )
    wall = (time.perf_counter() - t0) * 1000.0
    with open(report, encoding="utf-8") as f:
        data = json.load(f)
    if data.get("first_frame_ms") is None or data.get("first_list_page_ms") is None:
        raise RuntimeError("Missing first frame or first list. Check the synthetic store.")
    return wall, data["first_frame_ms"], data["first_list_page_ms"]


def summarize(name, exe, first, warm, mem):
    def med(i):
        vals = [r[i] for r in warm if r[i] is not None]
        return statistics.median(vals) if vals else float("nan")

    print(f"== {name} exe_bytes={os.path.getsize(exe)}")
    print(f"first: wall_ms={first[0]:.1f} first_frame_ms={first[1]} first_list_page_ms={first[2]}")
    print(
        f"warm(n={len(warm)}) median: wall_ms={med(0):.1f} first_frame_ms={med(1):.1f} "
        f"first_list_page_ms={med(2):.1f}"
    )
    if mem:
        print(f"idle_8s: working_set_mb={mem[0]:.1f} private_mb={mem[1]:.1f}")


def main():
    # bench_startup.py <exe> [<exe> ...] <db> [warm_runs]; several exes are
    # interleaved launch by launch so background load hits them equally.
    args = sys.argv[1:]
    warm_runs = 10
    if args and args[-1].isdigit():
        warm_runs = int(args.pop())
    if len(args) < 2 or warm_runs < 1:
        raise SystemExit("Usage: bench_startup.py <exe> [<exe> ...] <db> [positive warm_runs]")
    *exes, db = args
    if not os.path.isfile(db):
        raise SystemExit("Provide an existing synthetic database")
    scratch = tempfile.mkdtemp(prefix="memos-bench-")
    env = dict(os.environ, MEMOS_DESKTOP_HOME=scratch, MEMOS_NO_CRASH_DIALOG="1")
    env.pop("MEMOS_DESKTOP_SENTRY_DSN", None)
    report = os.path.join(scratch, "startup.json")
    try:
        # Smoke mode bypasses onboarding, but the idle launch normally does
        # not. Use the same list and consent state for every measurement.
        with open(os.path.join(scratch, "settings.json"), "w", encoding="utf-8") as f:
            json.dump(
                dict(
                    onboarding_completed=True,
                    crash_reporting_consent=False,
                    celebrated_100=True,
                    check_for_updates=False,
                    write_mode=False,
                ),
                f,
            )
        firsts, warms, mems = {}, {e: [] for e in exes}, {}
        for i, exe in enumerate(exes):
            fresh_exe = os.path.join(scratch, f"first-{i}.exe")
            shutil.copy2(exe, fresh_exe)
            firsts[exe] = launch(fresh_exe, db, env, report)
            launch(exe, db, env, report)  # untimed: first run of `exe` at its own path
        for run in range(warm_runs):
            for exe in reversed(exes) if run % 2 else exes:
                warms[exe].append(launch(exe, db, env, report))
        for exe in exes:
            proc = subprocess.Popen([exe, "--db", db, "--allow-multiple"], env=env)
            try:
                time.sleep(8)
                if proc.poll() is not None:
                    raise RuntimeError("The idle measurement exited before the sample")
                mems[exe] = memory_mb(proc.pid)
            finally:
                if proc.poll() is None:
                    proc.kill()
                proc.wait()
        for exe in exes:
            name = os.path.splitext(os.path.basename(exe))[0]
            summarize(name, exe, firsts[exe], warms[exe], mems[exe])
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


if __name__ == "__main__":
    main()
