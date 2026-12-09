"""Run the smoke_bench test binary N times and print the median of each metric.

Usage: python -I scripts/bench_smoke_median.py <smoke_bench test exe> [runs]
Build the exe with `cargo test --release --test smoke_bench --no-run`.
"""

import re
import statistics
import subprocess
import sys
from collections import defaultdict


def main():
    exe = sys.argv[1]
    runs = int(sys.argv[2]) if len(sys.argv) > 2 else 5
    samples = defaultdict(list)
    for _ in range(runs):
        out = subprocess.run(
            [exe, "--nocapture", "--test-threads=1"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout
        for line in out.splitlines():
            m = re.search(r"(BENCH_[A-Za-z0-9_]+):\s*(.*)", line)
            if not m:
                continue
            for key, val in re.findall(r"(\w+)=([0-9.]+)", m.group(2)):
                samples[f"{m.group(1)}.{key}"].append(float(val))
    for key in sorted(samples):
        vals = samples[key]
        print(
            f"{key}: median={statistics.median(vals):.2f} min={min(vals):.2f} max={max(vals):.2f}"
        )


if __name__ == "__main__":
    main()
