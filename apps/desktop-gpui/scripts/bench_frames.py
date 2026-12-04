"""Compare GPUI draw times between builds (needs `--features frame-bench`).

Usage: python -I scripts/bench_frames.py <exe> [<exe> ...] <db> [frames] [reps]

For each view (list, graph) the exes are run interleaved `reps` times with
`--bench-frames <frames>`; each run prints the median and p95 `Window::draw`
time over the whole run. MEMOS_DESKTOP_HOME is a throwaway directory.
"""

import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile


def main():
    args = sys.argv[1:]
    nums = []
    while args and args[-1].isdigit():
        nums.insert(0, int(args.pop()))
    frames = nums[0] if nums else 300
    reps = nums[1] if len(nums) > 1 else 5
    *exes, db = args
    for view in ("List", "Graph"):
        home = tempfile.mkdtemp(prefix="memos-frames-")
        with open(os.path.join(home, "settings.json"), "w", encoding="utf-8") as f:
            json.dump({"last_view_mode": view, "onboarding_completed": True}, f)
        env = dict(os.environ, MEMOS_DESKTOP_HOME=home, MEMOS_NO_CRASH_DIALOG="1")
        env.pop("MEMOS_DESKTOP_SENTRY_DSN", None)
        samples = {e: {"p50": [], "p95": []} for e in exes}
        try:
            for _ in range(reps):
                for exe in exes:
                    out = subprocess.run(
                        [
                            exe,
                            "--db",
                            db,
                            "--bench-frames",
                            str(frames),
                            "--startup-report",
                            os.path.join(home, "startup.json"),
                        ],
                        env=env,
                        capture_output=True,
                        text=True,
                        timeout=180,
                        check=True,
                    ).stdout
                    m = re.search(r"draw_p50_us=(\d+), draw_p95_us=(\d+)", out)
                    if not m:
                        raise SystemExit(f"no BENCH_FRAMES line from {exe}:\n{out}")
                    samples[exe]["p50"].append(int(m.group(1)))
                    samples[exe]["p95"].append(int(m.group(2)))
        finally:
            shutil.rmtree(home, ignore_errors=True)
        for exe in exes:
            name = os.path.splitext(os.path.basename(exe))[0]
            p50 = statistics.median(samples[exe]["p50"])
            p95 = statistics.median(samples[exe]["p95"])
            print(
                f"{view:5} {name}: draw_p50_us={p50:.0f} draw_p95_us={p95:.0f} (median of {reps} runs x {frames} frames)"
            )


if __name__ == "__main__":
    main()
