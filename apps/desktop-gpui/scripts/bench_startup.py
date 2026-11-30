"""Time memos-desktop startup and idle memory on a fixed store (Windows).

Usage: python -I scripts/bench_startup.py <exe> <db> [warm_runs]

Each launch uses `--smoke-exit-after-first-frame --startup-report`, so the app
quits once the first frame is painted and the first list page has loaded. The
first launch copies the exe to a fresh path (no prefetch trace, no OS image
cache for that path) and is reported as "first"; the rest are "warm". Idle
memory is read ~8 s after a normal launch. MEMOS_DESKTOP_HOME points at a
throwaway directory so the user's settings and logs are never touched.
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
    return wall, data.get("first_frame_ms"), data.get("first_list_page_ms")


def main():
    exe, db = sys.argv[1], sys.argv[2]
    warm_runs = int(sys.argv[3]) if len(sys.argv) > 3 else 10
    scratch = tempfile.mkdtemp(prefix="memos-bench-")
    env = dict(os.environ, MEMOS_DESKTOP_HOME=scratch, MEMOS_NO_CRASH_DIALOG="1")
    env.pop("MEMOS_DESKTOP_SENTRY_DSN", None)
    report = os.path.join(scratch, "startup.json")
    fresh_exe = os.path.join(scratch, "memos-desktop-first.exe")
    shutil.copy2(exe, fresh_exe)
    try:
        first = launch(fresh_exe, db, env, report)
        warm = [launch(exe, db, env, report) for _ in range(warm_runs)]

        proc = subprocess.Popen([exe, "--db", db], env=env)
        time.sleep(8)
        mem = memory_mb(proc.pid)
        proc.kill()
        proc.wait()

        def med(i):
            vals = [r[i] for r in warm if r[i] is not None]
            return statistics.median(vals) if vals else None

        print(f"exe_bytes={os.path.getsize(exe)}")
        print(f"first: wall_ms={first[0]:.1f} first_frame_ms={first[1]} first_list_page_ms={first[2]}")
        print(
            f"warm(n={warm_runs}) median: wall_ms={med(0):.1f} first_frame_ms={med(1):.1f} "
            f"first_list_page_ms={med(2):.1f}"
        )
        print("warm wall_ms:", " ".join(f"{r[0]:.0f}" for r in warm))
        if mem:
            print(f"idle_8s: working_set_mb={mem[0]:.1f} private_mb={mem[1]:.1f}")
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


if __name__ == "__main__":
    main()
